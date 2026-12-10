/**
 * Recipes (02 §8, amended 10/12): optional, versioned, written once. A change is a new version and version 1 stays as it was (a trigger refuses
 * an UPDATE); a recipe is archived, never deleted. A line says how much of a component ONE piece takes, typed in any unit of the component
 * (`1/50` allowed) and kept exactly in the component's own unit, six places (ported rules: Workspace `createRecipe · addRecipeVersion · archiveRecipe`,
 * zaki-workspace @ b2b4854, `src/server/services/manufacturing-production.ts`). A recipe holds no price.
 */
import type { Prisma, PrismaClient } from '@prisma/client';
import { audit } from '../audit/log';
import { type Dec, Decimal, fixed } from '../money/decimal';
import { inTx } from '../tx';
import { ItemError } from './items';
import { QtyError, exactSix, parseRatio } from './quantity';

type Client = PrismaClient | Prisma.TransactionClient;

export interface LineInput {
  materialItemId: string;
  /** As typed: `12`, `0.5`, `1/50`. */
  qty: string;
  /** Empty = the component's own unit; otherwise the label of one of its active pack units. */
  unitLabel?: string;
}

export interface ResolvedLine {
  materialItemId: string;
  position: number;
  qtyPerUnit: Dec;
  enteredQty: Dec;
  enteredText: string;
  enteredUnitLabel: string;
}

async function resolveLines(tx: Prisma.TransactionClient, productId: string, lines: LineInput[]): Promise<ResolvedLine[]> {
  if (lines.length === 0) throw new ItemError('الوصفة لازم فيها سطر واحد على الأقل');
  const seen = new Set<string>();
  const out: ResolvedLine[] = [];
  for (const [i, l] of lines.entries()) {
    if (seen.has(l.materialItemId)) throw new ItemError('نفس المكوّن مرتين بالوصفة');
    seen.add(l.materialItemId);
    const mat = await tx.item.findUnique({ where: { id: l.materialItemId }, include: { unit: true, units: true } });
    if (!mat || mat.kind !== 'MATERIAL' || !mat.isActive) throw new ItemError('في مكوّن مو موجود أو موقوف');
    if (mat.id === productId) throw new ItemError('المنتج ما بيدخل بوصفة نفسه');
    let ratio: { num: Dec; den: Dec };
    try {
      ratio = parseRatio(l.qty);
    } catch (e) {
      throw new ItemError(e instanceof QtyError ? `${mat.name}: ${e.message}` : 'اكتب الكمية');
    }
    if (ratio.num.isZero()) throw new ItemError(`${mat.name}: الكمية لازم تكون أكبر من صفر`);
    const label = (l.unitLabel ?? '').trim();
    let packNum = new Decimal(1);
    let packDen = new Decimal(1);
    let enteredUnitLabel = mat.unit.name;
    if (label && label !== mat.unit.name) {
      const pack = mat.units.find((u) => u.label === label && !u.archivedAt);
      if (!pack) throw new ItemError(`${mat.name}: وحدة «${label}» مو موجودة`);
      packNum = new Decimal(pack.num);
      packDen = new Decimal(pack.den);
      enteredUnitLabel = pack.label;
    }
    // one division at the end: 1/48 of a carton of 24 is exactly 0.5, not 0.4999…
    const entered = ratio.num.dividedBy(ratio.den);
    const perPiece = ratio.num.times(packNum).dividedBy(ratio.den.times(packDen));
    try {
      exactSix(perPiece); // what the recipe uses must be exact; the typed figure is kept as text, so 1/48 of a carton can show as typed
    } catch (e) {
      throw new ItemError(`${mat.name}: ${e instanceof QtyError ? e.message : 'الكمية مش دقيقة'}`);
    }
    out.push({ materialItemId: mat.id, position: i, qtyPerUnit: perPiece, enteredQty: entered.toDecimalPlaces(6), enteredText: l.qty.trim(), enteredUnitLabel });
  }
  return out;
}

const lineData = (versionId: string, l: ResolvedLine) => ({
  versionId,
  materialItemId: l.materialItemId,
  position: l.position,
  qtyPerUnit: fixed(l.qtyPerUnit, 6),
  enteredQty: fixed(l.enteredQty, 6),
  enteredText: l.enteredText,
  enteredUnitLabel: l.enteredUnitLabel,
});

export function createRecipe(client: Client, input: { itemId: string; name?: string; lines: LineInput[]; note?: string }, userId: string) {
  return inTx(client, async (tx) => {
    const item = await tx.item.findUnique({ where: { id: input.itemId } });
    if (!item || item.kind !== 'PRODUCT') throw new ItemError('الوصفة بتنعمل لمنتج');
    const lines = await resolveLines(tx, item.id, input.lines);
    const existing = await tx.recipe.count({ where: { itemId: item.id, archivedAt: null } });
    const recipe = await tx.recipe.create({ data: { itemId: item.id, name: (input.name ?? '').trim() || item.name, isDefault: existing === 0 } });
    const version = await tx.recipeVersion.create({ data: { recipeId: recipe.id, version: 1, note: input.note?.trim() || null, createdById: userId } });
    await tx.recipeLine.createMany({ data: lines.map((l) => lineData(version.id, l)) });
    await audit(tx, { userId, action: 'recipe.create', entity: 'Recipe', entityId: recipe.id, after: { itemId: item.id, lines: lines.length } });
    return { recipeId: recipe.id, versionId: version.id, version: 1 };
  });
}

/** A change is a new version; the old ones are never touched. */
export function addRecipeVersion(client: Client, recipeId: string, input: { lines: LineInput[]; note?: string }, userId: string) {
  return inTx(client, async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${'recipe:' + recipeId}))`;
    const recipe = await tx.recipe.findUnique({ where: { id: recipeId } });
    if (!recipe) throw new ItemError('الوصفة مو موجودة');
    if (recipe.archivedAt) throw new ItemError('الوصفة مؤرشفة');
    const lines = await resolveLines(tx, recipe.itemId, input.lines);
    const top = await tx.recipeVersion.aggregate({ where: { recipeId }, _max: { version: true } });
    const next = (top._max.version ?? 0) + 1;
    const version = await tx.recipeVersion.create({ data: { recipeId, version: next, note: input.note?.trim() || null, createdById: userId } });
    await tx.recipeLine.createMany({ data: lines.map((l) => lineData(version.id, l)) });
    await audit(tx, { userId, action: 'recipe.version', entity: 'Recipe', entityId: recipeId, after: { version: next, lines: lines.length } });
    return { recipeId, versionId: version.id, version: next };
  });
}

export function archiveRecipe(client: Client, recipeId: string, userId: string | null) {
  return inTx(client, async (tx) => {
    const r = await tx.recipe.findUnique({ where: { id: recipeId } });
    if (!r || r.archivedAt) throw new ItemError('الوصفة مو موجودة');
    await tx.recipe.update({ where: { id: recipeId }, data: { archivedAt: new Date(), isDefault: false } });
    await audit(tx, { userId, action: 'recipe.archive', entity: 'Recipe', entityId: recipeId });
  });
}

export interface RecipeView {
  id: string;
  name: string;
  isDefault: boolean;
  archived: boolean;
  version: number;
  versions: number;
  note: string | null;
  lines: { materialItemId: string; materialName: string; unitName: string; qtyPerUnit: string; enteredText: string; enteredUnitLabel: string }[];
}

/** The latest version of each recipe of a product, lines in the order they were saved. */
export async function recipesOf(client: Client, itemId: string): Promise<RecipeView[]> {
  const rows = await client.recipe.findMany({
    where: { itemId },
    orderBy: [{ archivedAt: { sort: 'asc', nulls: 'first' } }, { createdAt: 'asc' }],
    include: { versions: { orderBy: { version: 'desc' }, take: 1, include: { lines: { orderBy: { position: 'asc' } } } }, _count: { select: { versions: true } } },
  });
  const ids = rows.flatMap((r) => r.versions[0]?.lines.map((l) => l.materialItemId) ?? []);
  const mats = await client.item.findMany({ where: { id: { in: ids } }, include: { unit: true } });
  const byId = new Map(mats.map((m) => [m.id, m]));
  return rows.flatMap((r) => {
    const v = r.versions[0];
    if (!v) return [];
    return [{
      id: r.id, name: r.name, isDefault: r.isDefault, archived: !!r.archivedAt, version: v.version, versions: r._count.versions, note: v.note,
      lines: v.lines.map((l) => ({
        materialItemId: l.materialItemId,
        materialName: byId.get(l.materialItemId)?.name ?? '—',
        unitName: byId.get(l.materialItemId)?.unit.name ?? '',
        qtyPerUnit: String(l.qtyPerUnit),
        enteredText: l.enteredText,
        enteredUnitLabel: l.enteredUnitLabel,
      })),
    }];
  });
}
