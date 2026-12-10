/**
 * What the new-order screen shows once a product is chosen (02 §4.5 steps 2–3, 7): its components — those referenced «بيستعمل لـ» it, or every one with
 * `all` — each with what is available in the warehouse, the lot it will come from and that lot's unit price (the price is left out on the server without
 * the cost key). A recipe only pre-fills: quantities = `qtyPerUnit × pieces`; without one nothing is pre-filled or pre-ticked.
 */
import type { Prisma, PrismaClient } from '@prisma/client';
import { type Dec, D, ZERO, fixed } from '../money/decimal';
import { round3 } from '../money/round';
import { recipesOf } from '../items/recipes';
import { allocate, fifoOrder, unitCost } from '../stock/fifo';
import { orderFigures } from './common';

type Client = PrismaClient | Prisma.TransactionClient;

export interface ComponentLine {
  itemId: string;
  name: string;
  unitName: string;
  referenced: boolean;
  /** What the warehouse holds of it. */
  available: string;
  /** The lot it will come from first. */
  next: { number: string; day: string; unitCost: string | null; pending: boolean } | null;
  /** The next lot after it, shown when the quantity asked is more than the first lot holds. */
  after: { number: string; unitCost: string | null } | null;
  lots: { number: string; day: string; qty: string; unitCost: string | null; pending: boolean }[];
  /** From the recipe: what one piece takes. Null with no recipe or when the component is not in it. */
  qtyPerUnit: string | null;
  /** `qtyPerUnit × pieces` when the pieces were typed and the recipe has this component: the quantity to pre-fill and pre-tick. */
  prefill: string | null;
}

export interface ComponentsAnswer {
  lines: ComponentLine[];
  recipe: { id: string; version: number; name: string } | null;
  /** Components not referenced to the product that «كل المكوّنات» adds. */
  extra: number;
}

export async function componentsFor(client: Client, f: { productId: string; warehouseId: string; withCost: boolean; all: boolean; pieces?: string }): Promise<ComponentsAnswer> {
  const [uses, recipes, mats] = await Promise.all([
    client.componentUse.findMany({ where: { productItemId: f.productId }, select: { materialItemId: true } }),
    recipesOf(client, f.productId),
    client.item.findMany({ where: { kind: 'MATERIAL', isActive: true, hasVariants: false }, include: { unit: true }, orderBy: { name: 'asc' } }),
  ]);
  const recipe = recipes.find((r) => !r.archived && r.isDefault) ?? recipes.find((r) => !r.archived) ?? null;
  const perUnit = new Map((recipe?.lines ?? []).map((l) => [l.materialItemId, l.qtyPerUnit]));
  const ref = new Set([...uses.map((u) => u.materialItemId), ...perUnit.keys()]);
  const pieceCount = f.pieces && /^\d+(\.\d{1,3})?$/.test(f.pieces.trim()) && !D(f.pieces.trim()).isZero() ? f.pieces.trim() : '';
  const shown = mats.filter((m) => f.all || ref.has(m.id));
  const batches = await client.batch.findMany({ where: { warehouseId: f.warehouseId, itemId: { in: shown.map((m) => m.id) }, qtyOnHand: { gt: 0 } } });
  const lines: ComponentLine[] = shown.map((m) => {
    const lots = batches.filter((b) => b.itemId === m.id).sort(fifoOrder);
    const lotView = (b: (typeof lots)[number]) => {
      const uc = unitCost(b.valueBase.toString(), b.qtyOnHand.toString(), b.costPending);
      return { number: b.number, day: b.fifoAt.toISOString().slice(0, 10), qty: fixed(D(b.qtyOnHand), 3), unitCost: f.withCost && uc ? fixed(uc, 6) : null, pending: b.costPending };
    };
    const first = lots[0];
    const second = lots[1];
    return {
      itemId: m.id, name: m.name, unitName: m.unit.name, referenced: ref.has(m.id), available: fixed(lots.reduce((a, b) => a.plus(D(b.qtyOnHand)), ZERO), 3),
      next: first ? { number: first.number, day: first.fifoAt.toISOString().slice(0, 10), unitCost: lotView(first).unitCost, pending: first.costPending } : null,
      after: second ? { number: second.number, unitCost: lotView(second).unitCost } : null,
      lots: lots.map(lotView), qtyPerUnit: perUnit.get(m.id) ?? null,
      prefill: perUnit.has(m.id) && pieceCount ? prefillQty(perUnit.get(m.id)!, pieceCount) : null,
    };
  });
  // referenced first, then the rest by name
  lines.sort((a, b) => (a.referenced === b.referenced ? 0 : a.referenced ? -1 : 1));
  return { lines, recipe: recipe ? { id: recipe.id, version: recipe.version, name: recipe.name } : null, extra: mats.filter((m) => !ref.has(m.id)).length };
}

/** `qtyPerUnit × pieces`, to the three places a quantity is kept in (rounded up, so the pre-filled amount is never short of what the recipe needs). */
export function prefillQty(qtyPerUnit: string, pieces: string): string {
  const raw = D(qtyPerUnit).times(D(pieces));
  const r = round3(raw);
  return fixed(r.lessThan(raw) ? r.plus(D('0.001')) : r, 3).replace(/(\.\d*?)0+$/, '$1').replace(/\.$/, '');
}

/** «حسب الوصفة: n»: how many pieces what is in the order now would make by the recipe it was opened with (the smallest over its lines, whole pieces). */
export async function suggestPieces(client: Client, orderId: string): Promise<string | null> {
  const order = await client.assemblyOrder.findUnique({ where: { id: orderId } });
  if (!order?.recipeVersionId) return null;
  const lines = await client.recipeLine.findMany({ where: { versionId: order.recipeVersionId } });
  if (lines.length === 0) return null;
  const f = await orderFigures(client, orderId);
  let best: Dec | null = null;
  for (const l of lines) {
    const have = f.materials.find((m) => m.materialItemId === l.materialItemId)?.qty ?? ZERO;
    const n = have.dividedBy(D(l.qtyPerUnit)).floor();
    if (best === null || n.lessThan(best)) best = n;
  }
  return best && best.greaterThan(ZERO) ? fixed(best, 0) : null;
}

export interface PullPreview {
  /** What the press would take out, in the base currency. Null without the cost key. */
  value: string | null;
  /** Per component: the sentence that blocks «اسحب». */
  problems: Record<string, string>;
  /** A lot with no price is among them. */
  unpriced: boolean;
}

/** «قيمة اللي بتسحبه» while he types: the same FIFO function the real pull uses, run on the lots as they are, writing nothing. */
export async function previewPull(client: Client, f: { warehouseId: string; lines: { materialItemId: string; qty: string }[]; withCost: boolean }): Promise<PullPreview> {
  const out: PullPreview = { value: null, problems: {}, unpriced: false };
  let total: Dec = ZERO;
  for (const l of f.lines) {
    if (!l.qty.trim()) continue;
    let qty: Dec;
    try {
      qty = D(l.qty.replace(/,/g, ''));
    } catch {
      out.problems[l.materialItemId] = 'اكتب رقم';
      continue;
    }
    if (!qty.greaterThan(ZERO)) {
      out.problems[l.materialItemId] = 'الكمية لازم تكون أكبر من صفر';
      continue;
    }
    const item = await client.item.findUnique({ where: { id: l.materialItemId } });
    const lots = await client.batch.findMany({ where: { warehouseId: f.warehouseId, itemId: l.materialItemId, qtyOnHand: { gt: 0 } } });
    const have = lots.reduce((a, b) => a.plus(D(b.qtyOnHand)), ZERO);
    if (qty.greaterThan(have)) {
      out.problems[l.materialItemId] = `${item?.name ?? ''}: المتاح ${fixed(have, 3).replace(/(\.\d*?)0+$/, '$1').replace(/\.$/, '')} بس`;
      continue;
    }
    const { pieces } = allocate(lots.map((b) => ({ id: b.id, fifoAt: b.fifoAt, receivedAt: b.receivedAt, avail: b.qtyOnHand.toString(), qtyOnHand: b.qtyOnHand.toString(), valueBase: b.valueBase.toString(), costPending: b.costPending })), qty);
    for (const p of pieces) {
      total = total.plus(p.valueBase);
      if (p.unpriced) out.unpriced = true;
    }
  }
  if (f.withCost) out.value = fixed(total, 6);
  return out;
}
