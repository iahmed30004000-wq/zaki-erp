/**
 * Ties every product of the order system's registry to one item (03-build-plan S04 logic), in this order:
 *  (1) twins named by `pairs` → the same item;  (2) an item with the same SKU → link AUTO_SKU;
 *  (3) the same normalised name as an item already tied in another store → PROPOSED, never applied: it waits in «منتجات بلا ربط» for one tap;
 *  (4) otherwise a new item (kind PRODUCT, sourcing from the order system's `source_type`, `isTest` for a bench store).
 * A rename in the order system updates the mirror (the registry snapshot), never the item.
 */
import type { Prisma, PrismaClient } from '@prisma/client';
import { audit } from '../audit/log';
import { OMS } from '../links/contract';
import { pushOpeningStock } from '../links/push/opening-stock';
import { pushProductLinks } from '../links/push/product-links';
import { inTx } from '../tx';
import { ItemError, createItem, defaultUnitId, optionKeyOf } from './items';
import type { Sourcing } from './labels';

type Client = PrismaClient | Prisma.TransactionClient;

export interface OmsVariant { id: string; label: string; option_values?: string[] }
export interface OmsProduct {
  id: string;
  store_id: string;
  sku?: string | null;
  name: string;
  source_type?: string | null;
  variants?: OmsVariant[];
}
interface Snapshot { products?: OmsProduct[]; pairs?: { product_a_id: string; product_b_id: string }[] }

/** Names compare without marks, hamza forms, case or punctuation. */
export function normName(s: string): string {
  return s
    .normalize('NFKC')
    .replace(/[ً-ٰٟـ]/g, '')
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ة/g, 'ه')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

const snapshotOf = async (client: Client): Promise<Snapshot> => ((await client.registrySnapshot.findUnique({ where: { source: OMS } }))?.data ?? {}) as Snapshot;

const sourcingFor = (t?: string | null): Sourcing => (t === 'MANUFACTURED' ? 'IN_HOUSE' : 'READY');

async function mapVariants(tx: Prisma.TransactionClient, itemId: string, variants: OmsVariant[] | undefined): Promise<void> {
  for (const v of variants ?? []) {
    if (await tx.variantLink.findUnique({ where: { omsVariantId: v.id } })) continue;
    const key = optionKeyOf(v.option_values ?? [], v.label);
    const iv =
      (await tx.itemVariant.findUnique({ where: { itemId_optionKey: { itemId, optionKey: key } } })) ??
      (await tx.itemVariant.create({ data: { itemId, label: v.label, optionKey: key } }));
    await tx.variantLink.create({ data: { itemVariantId: iv.id, omsVariantId: v.id } });
  }
  if ((variants ?? []).length) await tx.item.update({ where: { id: itemId }, data: { hasVariants: true } });
}

async function tie(tx: Prisma.TransactionClient, p: OmsProduct, itemId: string, by: string, userId: string | null): Promise<void> {
  const firstTie = (await tx.productLink.count({ where: { itemId } })) === 0;
  await tx.productLink.create({ data: { itemId, omsProductId: p.id, omsStoreId: p.store_id, linkedBy: by } });
  await mapVariants(tx, itemId, p.variants);
  await pushProductLinks(tx, [p.id]);
  // the units the item already holds were never told to the counter (an untied item sends nothing): tell them once, with the first tie
  if (firstTie) await pushOpeningStock(tx, itemId);
  await audit(tx, { userId, action: 'item.link', entity: 'Item', entityId: itemId, after: { omsProductId: p.id, by } });
}

export type Decision =
  | { action: 'LINKED' }
  | { action: 'LINK'; itemId: string; by: 'AUTO_SKU' | 'AUTO_PAIR' }
  | { action: 'PROPOSE'; itemId: string }
  | { action: 'CREATE' };

/** What would be done with a product, without doing it. */
export async function decide(client: Client, p: OmsProduct, snap: Snapshot): Promise<Decision> {
  if (await client.productLink.findUnique({ where: { omsProductId: p.id } })) return { action: 'LINKED' };
  // (1) a twin that is already tied
  for (const pair of snap.pairs ?? []) {
    const other = pair.product_a_id === p.id ? pair.product_b_id : pair.product_b_id === p.id ? pair.product_a_id : null;
    if (!other) continue;
    const l = await client.productLink.findUnique({ where: { omsProductId: other } });
    if (l) return { action: 'LINK', itemId: l.itemId, by: 'AUTO_PAIR' };
  }
  // (2) the same SKU
  const sku = p.sku?.trim();
  if (sku) {
    const it = await client.item.findFirst({ where: { sku: { equals: sku, mode: 'insensitive' }, kind: 'PRODUCT' } });
    if (it) return { action: 'LINK', itemId: it.id, by: 'AUTO_SKU' };
  }
  // (3) the same name in another store: a proposal only
  const want = normName(p.name);
  if (want) {
    const tied = await client.item.findMany({ where: { kind: 'PRODUCT', isActive: true, links: { some: { omsStoreId: { not: p.store_id } } } }, select: { id: true, name: true } });
    const hit = tied.find((i) => normName(i.name) === want);
    if (hit) return { action: 'PROPOSE', itemId: hit.id };
  }
  return { action: 'CREATE' };
}

async function createFrom(tx: Prisma.TransactionClient, p: OmsProduct, userId: string | null) {
  const store = await tx.storeMirror.findUnique({ where: { id: p.store_id } });
  const item = await createItem(
    tx,
    { name: p.name, kind: 'PRODUCT', sourcing: sourcingFor(p.source_type), unitId: await defaultUnitId(tx), sku: p.sku, isTest: store?.isTest ?? false, isSample: store?.isSample ?? false },
    userId
  );
  await tie(tx, p, item.id, p.sku?.trim() ? 'AUTO_SKU' : 'AUTO_NAME', userId);
  return item;
}

export interface AutoLinkResult { linked: number; created: number; proposed: number }

/** Applies the plan to every product of the last registry read (or just one). Proposals are left for the owner. */
export function applyAutoLink(client: Client, userId: string | null, only?: string): Promise<AutoLinkResult> {
  return inTx(client, async (tx) => {
    const snap = await snapshotOf(tx);
    const res: AutoLinkResult = { linked: 0, created: 0, proposed: 0 };
    for (const p of snap.products ?? []) {
      if (only && p.id !== only) continue;
      const d = await decide(tx, p, snap);
      if (d.action === 'LINK') { await tie(tx, p, d.itemId, d.by, userId); res.linked++; }
      else if (d.action === 'CREATE') { await createFrom(tx, p, userId); res.created++; }
      else if (d.action === 'PROPOSE') res.proposed++;
    }
    return res;
  });
}

/** One tap on a proposal: «ربطه بـ…». */
export function linkProduct(client: Client, omsProductId: string, itemId: string, userId: string | null) {
  return inTx(client, async (tx) => {
    const snap = await snapshotOf(tx);
    const p = (snap.products ?? []).find((x) => x.id === omsProductId);
    if (!p) throw new ItemError('هالمنتج مو بقراءة مدير الطلبات');
    if (await tx.productLink.findUnique({ where: { omsProductId } })) throw new ItemError('هالمنتج مربوط من قبل');
    const item = await tx.item.findUnique({ where: { id: itemId } });
    if (!item || item.kind !== 'PRODUCT') throw new ItemError('الصنف مو موجود');
    await tie(tx, p, itemId, 'MANUAL', userId);
  });
}

/** One tap: «اعمل صنف جديد». */
export function createItemForProduct(client: Client, omsProductId: string, userId: string | null) {
  return inTx(client, async (tx) => {
    const snap = await snapshotOf(tx);
    const p = (snap.products ?? []).find((x) => x.id === omsProductId);
    if (!p) throw new ItemError('هالمنتج مو بقراءة مدير الطلبات');
    if (await tx.productLink.findUnique({ where: { omsProductId } })) throw new ItemError('هالمنتج مربوط من قبل');
    return createFrom(tx, p, userId);
  });
}

export interface UnlinkedRow {
  productId: string;
  name: string;
  sku: string | null;
  storeName: string;
  proposal: { itemId: string; itemName: string } | null;
}

/**
 * How many products of each store have no item yet (the go-live check), in two reads: the list and its links. No proposal is
 * worked out here. null = the order system's product list has not arrived (that is not «nothing unlinked»).
 */
export async function unlinkedCountByStore(client: Client): Promise<Map<string, number> | null> {
  const products = (await snapshotOf(client)).products;
  if (!Array.isArray(products)) return null;
  const linked = new Set(
    (await client.productLink.findMany({ where: { omsProductId: { in: products.map((p) => p.id) } }, select: { omsProductId: true } })).map((l) => l.omsProductId)
  );
  const out = new Map<string, number>();
  for (const p of products) if (!linked.has(p.id)) out.set(p.store_id, (out.get(p.store_id) ?? 0) + 1);
  return out;
}

/** Products of the order system not yet tied to an item, each with its proposal if there is one. */
export async function unlinkedProducts(client: Client): Promise<UnlinkedRow[]> {
  const snap = await snapshotOf(client);
  const stores = new Map((await client.storeMirror.findMany({ select: { id: true, name: true } })).map((s) => [s.id, s.name]));
  const out: UnlinkedRow[] = [];
  for (const p of snap.products ?? []) {
    const d = await decide(client, p, snap);
    if (d.action === 'LINKED') continue;
    let proposal: UnlinkedRow['proposal'] = null;
    if (d.action === 'PROPOSE') proposal = { itemId: d.itemId, itemName: (await client.item.findUniqueOrThrow({ where: { id: d.itemId } })).name };
    out.push({ productId: p.id, name: p.name, sku: p.sku ?? null, storeName: stores.get(p.store_id) ?? '—', proposal });
  }
  return out;
}
