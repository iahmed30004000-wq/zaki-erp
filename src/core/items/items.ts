/**
 * Items (02 §2): one stock identity per article, however many stores list it. Materials and accessories are items too.
 * Nothing is deleted: an item, a variant, a pack unit is stopped or archived and keeps its history.
 * Pack units are exact (num/den of the item's own unit): 1 كرتونة = 24 علبة converts both ways with no remainder
 * (ported from Workspace `MaterialUnit`, zaki-workspace @ b2b4854, `src/server/services/manufacturing.ts`).
 */
import type { Prisma, PrismaClient } from '@prisma/client';
import { audit } from '../audit/log';
import { type Dec, D, Decimal } from '../money/decimal';
import { getSetting } from '../settings/settings';
import { inTx } from '../tx';
import { KINDS, type Kind, SOURCING, type Sourcing } from './labels';

type Client = PrismaClient | Prisma.TransactionClient;

/** A refusal with a sentence the screen shows as it is. */
export class ItemError extends Error {}

const clean = (t: string | undefined | null) => (t ?? '').trim().replace(/\s+/g, ' ');

/** The next code: the owner's prefix and a running number, taken under a lock so two people never get the same one. */
export async function nextSku(tx: Prisma.TransactionClient): Promise<string> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('item-sku'))`;
  const prefix = await getSetting(tx, 'items.skuPrefix');
  const rows = await tx.item.findMany({ where: { sku: { startsWith: prefix } }, select: { sku: true } });
  let top = 0;
  for (const r of rows) {
    const n = /^\d+$/.test(r.sku.slice(prefix.length)) ? Number.parseInt(r.sku.slice(prefix.length), 10) : 0;
    if (n > top) top = n;
  }
  return `${prefix}${String(top + 1).padStart(6, '0')}`;
}

export interface NewItem {
  name: string;
  kind: Kind;
  sourcing?: Sourcing;
  unitId?: string;
  categoryId?: string | null;
  sku?: string | null;
  isTest?: boolean;
  isSample?: boolean;
}

export async function defaultUnitId(client: Client): Promise<string> {
  const name = await getSetting(client, 'items.defaultUnitName');
  const u = (await client.unit.findFirst({ where: { name, isActive: true } })) ?? (await client.unit.findFirst({ where: { isActive: true }, orderBy: { createdAt: 'asc' } }));
  if (!u) throw new ItemError('ما في وحدات، أضف وحدة أول');
  return u.id;
}

export function createItem(client: Client, input: NewItem, userId: string | null) {
  return inTx(client, async (tx) => {
    const name = clean(input.name);
    if (!name) throw new ItemError('اكتب اسم الصنف');
    if (!KINDS.includes(input.kind)) throw new ItemError('نوع الصنف مش معروف');
    const sourcing = input.kind === 'MATERIAL' ? 'READY' : input.sourcing ?? 'IN_HOUSE';
    if (!SOURCING.includes(sourcing)) throw new ItemError('نوع التصنيع مش معروف');
    const unitId = input.unitId || (await defaultUnitId(tx));
    const unit = await tx.unit.findUnique({ where: { id: unitId } });
    if (!unit?.isActive) throw new ItemError('الوحدة مو موجودة أو موقوفة');
    if (input.categoryId) {
      const cat = await tx.category.findUnique({ where: { id: input.categoryId } });
      if (!cat?.isActive) throw new ItemError('التصنيف مو موجود أو موقوف');
      if (cat.kind !== 'BOTH' && cat.kind !== input.kind) throw new ItemError('هالتصنيف مش لهالنوع');
    }
    let sku = clean(input.sku);
    if (sku && (await tx.item.findUnique({ where: { sku } }))) sku = '';
    if (!sku) sku = await nextSku(tx);
    const item = await tx.item.create({
      data: { sku, name, kind: input.kind, sourcing, unitId, categoryId: input.categoryId || null, isTest: input.isTest ?? false, isSample: input.isSample ?? false },
    });
    await audit(tx, { userId, action: 'item.create', entity: 'Item', entityId: item.id, after: { sku, name, kind: input.kind, sourcing } });
    return item;
  });
}

export function updateItem(
  client: Client,
  id: string,
  patch: { name?: string; sourcing?: Sourcing; categoryId?: string | null; isTest?: boolean },
  userId: string | null
) {
  return inTx(client, async (tx) => {
    const before = await tx.item.findUnique({ where: { id } });
    if (!before) throw new ItemError('الصنف مو موجود');
    const data: Prisma.ItemUncheckedUpdateInput = {};
    if (patch.name !== undefined) {
      const n = clean(patch.name);
      if (!n) throw new ItemError('اكتب اسم الصنف');
      data.name = n;
    }
    if (patch.sourcing !== undefined) {
      if (!SOURCING.includes(patch.sourcing)) throw new ItemError('نوع التصنيع مش معروف');
      if (before.kind === 'MATERIAL') throw new ItemError('المكوّن ما إله نوع تصنيع');
      data.sourcing = patch.sourcing;
    }
    if (patch.categoryId !== undefined) {
      if (patch.categoryId) {
        const cat = await tx.category.findUnique({ where: { id: patch.categoryId } });
        if (!cat?.isActive) throw new ItemError('التصنيف مو موجود أو موقوف');
        if (cat.kind !== 'BOTH' && cat.kind !== before.kind) throw new ItemError('هالتصنيف مش لهالنوع');
      }
      data.categoryId = patch.categoryId || null;
    }
    if (patch.isTest !== undefined) data.isTest = patch.isTest;
    await tx.item.update({ where: { id }, data });
    await audit(tx, { userId, action: 'item.update', entity: 'Item', entityId: id, before: { name: before.name, sourcing: before.sourcing, categoryId: before.categoryId, isTest: before.isTest }, after: data });
  });
}

export function setItemActive(client: Client, id: string, active: boolean, userId: string | null) {
  return inTx(client, async (tx) => {
    const item = await tx.item.findUnique({ where: { id } });
    if (!item) throw new ItemError('الصنف مو موجود');
    if (item.isActive === active) return;
    await tx.item.update({ where: { id }, data: { isActive: active } });
    await audit(tx, { userId, action: active ? 'item.restore' : 'item.stop', entity: 'Item', entityId: id, before: { isActive: item.isActive }, after: { isActive: active } });
  });
}

/* ── variants ── */

/** The same colour and size in two stores is one variant: the key is the sorted option labels. */
export const optionKeyOf = (options: string[], label: string): string => {
  const parts = options.map(clean).filter(Boolean).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  return parts.length ? parts.join('|') : clean(label);
};

export function addVariant(client: Client, itemId: string, label: string, options: string[], userId: string | null) {
  return inTx(client, async (tx) => {
    const item = await tx.item.findUnique({ where: { id: itemId } });
    if (!item) throw new ItemError('الصنف مو موجود');
    const l = clean(label);
    if (!l) throw new ItemError('اكتب اسم اللون أو المقاس');
    const optionKey = optionKeyOf(options.length ? options : [l], l);
    const found = await tx.itemVariant.findUnique({ where: { itemId_optionKey: { itemId, optionKey } } });
    if (found) {
      if (found.isActive) throw new ItemError('هاد اللون أو المقاس موجود');
      await tx.itemVariant.update({ where: { id: found.id }, data: { isActive: true } });
      return found;
    }
    const v = await tx.itemVariant.create({ data: { itemId, label: l, optionKey } });
    if (!item.hasVariants) await tx.item.update({ where: { id: itemId }, data: { hasVariants: true } });
    await audit(tx, { userId, action: 'item.variant_add', entity: 'ItemVariant', entityId: v.id, after: { itemId, label: l, optionKey } });
    return v;
  });
}

export function setVariantActive(client: Client, variantId: string, active: boolean, userId: string | null) {
  return inTx(client, async (tx) => {
    const v = await tx.itemVariant.findUnique({ where: { id: variantId } });
    if (!v) throw new ItemError('مو موجود');
    if (v.isActive === active) return;
    await tx.itemVariant.update({ where: { id: variantId }, data: { isActive: active } });
    await audit(tx, { userId, action: active ? 'item.variant_restore' : 'item.variant_stop', entity: 'ItemVariant', entityId: variantId, before: { isActive: v.isActive }, after: { isActive: active } });
  });
}

/* ── pack units: exact ── */

export interface PackUnit { label: string; num: number; den: number }

export function addItemUnit(client: Client, itemId: string, input: { label: string; num: string; den?: string }, userId: string | null) {
  return inTx(client, async (tx) => {
    const item = await tx.item.findUnique({ where: { id: itemId }, include: { unit: true } });
    if (!item) throw new ItemError('الصنف مو موجود');
    const label = clean(input.label);
    if (!label) throw new ItemError('اكتب اسم الوحدة');
    if (label === item.unit.name) throw new ItemError('هاي وحدة الصنف الأساسية');
    const num = /^\d{1,7}$/.test(input.num.trim()) ? Number.parseInt(input.num, 10) : 0;
    const den = input.den === undefined || input.den.trim() === '' ? 1 : /^\d{1,7}$/.test(input.den.trim()) ? Number.parseInt(input.den, 10) : 0;
    if (num < 1 || den < 1) throw new ItemError('اكتب كام وحدة أساسية بالواحدة: رقم صحيح أكبر من صفر');
    const found = await tx.itemUnit.findUnique({ where: { itemId_label: { itemId, label } } });
    if (found && !found.archivedAt) throw new ItemError('فيه وحدة بهالاسم');
    const row = found
      ? await tx.itemUnit.update({ where: { id: found.id }, data: { num, den, archivedAt: null } })
      : await tx.itemUnit.create({ data: { itemId, label, num, den } });
    await audit(tx, { userId, action: 'item.unit_add', entity: 'ItemUnit', entityId: row.id, after: { itemId, label, num, den } });
    return row;
  });
}

export function archiveItemUnit(client: Client, id: string, userId: string | null) {
  return inTx(client, async (tx) => {
    const u = await tx.itemUnit.findUnique({ where: { id } });
    if (!u || u.archivedAt) throw new ItemError('مو موجودة');
    await tx.itemUnit.update({ where: { id }, data: { archivedAt: new Date() } });
    await audit(tx, { userId, action: 'item.unit_archive', entity: 'ItemUnit', entityId: id, before: { label: u.label } });
  });
}

/** `qty` of the pack unit, in the item's own unit: exact (Decimal), both ways. */
export const packToBase = (qty: string | Dec, u: Pick<PackUnit, 'num' | 'den'>): Dec => D(qty).times(new Decimal(u.num)).dividedBy(new Decimal(u.den));
export const baseToPack = (qty: string | Dec, u: Pick<PackUnit, 'num' | 'den'>): Dec => D(qty).times(new Decimal(u.den)).dividedBy(new Decimal(u.num));

/* ── «بيستعمل لـ» ── */

/** Replaces the set of products a component serves. A suggestion, never a lock: nothing else reads it as a rule. */
export function setComponentUses(client: Client, materialItemId: string, productItemIds: string[], userId: string | null) {
  return inTx(client, async (tx) => {
    const mat = await tx.item.findUnique({ where: { id: materialItemId } });
    if (!mat || mat.kind !== 'MATERIAL') throw new ItemError('هاد مش مكوّن');
    const wanted = [...new Set(productItemIds)];
    const products = await tx.item.findMany({ where: { id: { in: wanted }, kind: 'PRODUCT' }, select: { id: true } });
    if (products.length !== wanted.length) throw new ItemError('في منتج مو موجود');
    const have = await tx.componentUse.findMany({ where: { materialItemId } });
    const add = wanted.filter((id) => !have.some((h) => h.productItemId === id));
    const drop = have.filter((h) => !wanted.includes(h.productItemId));
    if (drop.length) await tx.componentUse.deleteMany({ where: { id: { in: drop.map((d) => d.id) } } });
    if (add.length) await tx.componentUse.createMany({ data: add.map((productItemId) => ({ materialItemId, productItemId })) });
    if (add.length || drop.length) {
      await audit(tx, { userId, action: 'item.uses_set', entity: 'Item', entityId: materialItemId, before: { products: have.map((h) => h.productItemId) }, after: { products: wanted } });
    }
  });
}

/** «اربطه بالمنتج»: adds one reference (and does nothing if it is there). */
export function addComponentUse(client: Client, materialItemId: string, productItemId: string, userId: string | null) {
  return inTx(client, async (tx) => {
    const [mat, prod] = await Promise.all([tx.item.findUnique({ where: { id: materialItemId } }), tx.item.findUnique({ where: { id: productItemId } })]);
    if (!mat || mat.kind !== 'MATERIAL') throw new ItemError('هاد مش مكوّن');
    if (!prod || prod.kind !== 'PRODUCT') throw new ItemError('هاد مش منتج');
    const found = await tx.componentUse.findUnique({ where: { materialItemId_productItemId: { materialItemId, productItemId } } });
    if (found) return false;
    await tx.componentUse.create({ data: { materialItemId, productItemId } });
    await audit(tx, { userId, action: 'item.use_add', entity: 'Item', entityId: materialItemId, after: { productItemId } });
    return true;
  });
}

export function removeComponentUse(client: Client, materialItemId: string, productItemId: string, userId: string | null) {
  return inTx(client, async (tx) => {
    const res = await tx.componentUse.deleteMany({ where: { materialItemId, productItemId } });
    if (res.count) await audit(tx, { userId, action: 'item.use_remove', entity: 'Item', entityId: materialItemId, before: { productItemId } });
    return res.count > 0;
  });
}

/* ── reading ── */

export interface ItemFilters {
  tab: Kind;
  q?: string;
  sourcing?: Sourcing;
  categoryId?: string;
  /** A product with no store product tied to it. */
  needsLink?: boolean;
  /** true = only test items, false = hide them (the default for the owner's day). */
  test?: boolean;
  includeStopped?: boolean;
}

export interface ItemRow {
  id: string;
  sku: string;
  name: string;
  kind: Kind;
  sourcing: Sourcing;
  unitName: string;
  categoryName: string | null;
  isTest: boolean;
  isSample: boolean;
  isActive: boolean;
  links: number;
  variants: number;
}

export async function listItems(client: Client, f: ItemFilters): Promise<ItemRow[]> {
  const where: Prisma.ItemWhereInput = { kind: f.tab };
  if (!f.includeStopped) where.isActive = true;
  if (f.q?.trim()) where.OR = [{ name: { contains: f.q.trim(), mode: 'insensitive' } }, { sku: { contains: f.q.trim(), mode: 'insensitive' } }];
  if (f.sourcing) where.sourcing = f.sourcing;
  if (f.categoryId) where.categoryId = f.categoryId;
  if (f.needsLink) where.links = { none: {} };
  if (f.test === true) where.isTest = true;
  if (f.test === false) where.isTest = false;
  const rows = await client.item.findMany({
    where,
    orderBy: [{ name: 'asc' }, { sku: 'asc' }],
    include: { unit: true, category: true, _count: { select: { links: true, variants: true } } },
  });
  return rows.map((r) => ({
    id: r.id, sku: r.sku, name: r.name, kind: r.kind as Kind, sourcing: r.sourcing as Sourcing, unitName: r.unit.name,
    categoryName: r.category?.name ?? null, isTest: r.isTest, isSample: r.isSample, isActive: r.isActive, links: r._count.links, variants: r._count.variants,
  }));
}
