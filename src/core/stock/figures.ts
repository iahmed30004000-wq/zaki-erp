/**
 * What is in the warehouses, by warehouse × item × variant (02 §4.1): `onHand`, the value of what has a price, the unit cost of that, and the age of the
 * oldest batch. A batch received «بدون سعر» counts in `onHand` and in `pendingQty` but is outside the value and the unit cost, until its price is written.
 * Cost is a key: without `withCost` the value and the unit cost are left out on the server.
 */
import type { Prisma, PrismaClient } from '@prisma/client';
import { D, ZERO, fixed } from '../money/decimal';
import { round6 } from '../money/round';
import { type Dec } from '../money/decimal';
import { takeValue, unitCost } from './fifo';

type Client = PrismaClient | Prisma.TransactionClient;

export interface FigureRow {
  warehouseId: string;
  itemId: string;
  itemVariantId: string | null;
  onHand: string;
  /** Null for a person without the cost key. */
  valueBase: string | null;
  unitCost: string | null;
  /** Whole days since the oldest batch that still holds some. */
  oldestAgeDays: number | null;
  batches: number;
  /** Units in batches that have no price yet: outside the value and the unit cost. */
  pendingQty: string;
}

const DAY = 86_400_000;

export async function stockFigures(client: Client, f: { warehouseId?: string; itemId?: string; withCost: boolean; now?: Date }): Promise<FigureRow[]> {
  const now = f.now ?? new Date();
  const batches = await client.batch.findMany({
    where: { qtyOnHand: { gt: 0 }, ...(f.warehouseId ? { warehouseId: f.warehouseId } : {}), ...(f.itemId ? { itemId: f.itemId } : {}) },
    include: { variants: true },
  });
  const acc = new Map<string, { warehouseId: string; itemId: string; itemVariantId: string | null; onHand: Dec; value: Dec; priced: Dec; pending: Dec; oldest: number; n: number }>();
  const add = (b: (typeof batches)[number], variantId: string | null, qty: Dec) => {
    if (qty.lessThanOrEqualTo(ZERO)) return;
    const k = `${b.warehouseId}|${b.itemId}|${variantId ?? ''}`;
    const row = acc.get(k) ?? { warehouseId: b.warehouseId, itemId: b.itemId, itemVariantId: variantId, onHand: ZERO, value: ZERO, priced: ZERO, pending: ZERO, oldest: Infinity, n: 0 };
    row.onHand = row.onHand.plus(qty);
    if (b.costPending) row.pending = row.pending.plus(qty);
    else {
      row.value = row.value.plus(takeValue(b.valueBase, b.qtyOnHand, qty));
      row.priced = row.priced.plus(qty);
    }
    row.oldest = Math.min(row.oldest, b.fifoAt.getTime());
    row.n += 1;
    acc.set(k, row);
  };
  for (const b of batches) {
    if (b.variants.length) for (const v of b.variants) add(b, v.itemVariantId, D(v.qtyOnHand));
    else add(b, null, D(b.qtyOnHand));
  }
  return [...acc.values()]
    .map((r) => ({
      warehouseId: r.warehouseId, itemId: r.itemId, itemVariantId: r.itemVariantId, onHand: fixed(r.onHand, 3),
      valueBase: f.withCost ? fixed(r.value, 6) : null, unitCost: f.withCost && r.priced.greaterThan(ZERO) ? fixed(round6(r.value.dividedBy(r.priced)), 6) : null,
      oldestAgeDays: Number.isFinite(r.oldest) ? Math.max(0, Math.floor((now.getTime() - r.oldest) / DAY)) : null, batches: r.n, pendingQty: fixed(r.pending, 3),
    }))
    .sort((a, b) => (a.warehouseId + a.itemId + (a.itemVariantId ?? '') < b.warehouseId + b.itemId + (b.itemVariantId ?? '') ? -1 : 1));
}

export interface BatchRow {
  id: string;
  number: string;
  warehouseId: string;
  warehouseName: string;
  supplierName: string | null;
  kind: string;
  status: string;
  receivedAt: string;
  ageDays: number;
  qtyIn: string;
  qtyOnHand: string;
  /** Null for a person without the cost key, and while the batch has no price. */
  unitCost: string | null;
  valueBase: string | null;
  costPending: boolean;
  /** Fix 1b: the batch has a cost line with no exchange rate yet (it waits for the rate, not for a price typed by hand). */
  ratePending: boolean;
  /** The next one out of its warehouse (the oldest that still holds some). */
  isNext: boolean;
  variants: { itemVariantId: string; label: string; qtyOnHand: string }[];
  hasProof: boolean;
  proofFileId: string | null;
  proofNote: string | null;
  corrections: number;
  /** `amountBase` is null while the line's currency has no rate (Fix 1b): the screen shows its own-currency `amount` and «— بده سعر صرف». */
  costLines: { id: string; costTypeName: string; amount: string; currencyCode: string; commissionAmount: string | null; amountBase: string | null; commissionBase: string; appliesTo: string; day: string }[] | null;
}

/** The batches of one item, oldest first, each with its count, its own unit cost and its age. Cost fields are cut for a person without the cost key. */
export async function batchesOfItem(client: Client, itemId: string, o: { withCost: boolean; includeClosed?: boolean; now?: Date }): Promise<BatchRow[]> {
  const now = o.now ?? new Date();
  const batches = await client.batch.findMany({
    where: { itemId, ...(o.includeClosed ? {} : { qtyOnHand: { gt: 0 } }) },
    include: { variants: true, costLines: { orderBy: { createdAt: 'asc' } }, corrections: { select: { seq: true } } },
    orderBy: [{ fifoAt: 'asc' }, { receivedAt: 'asc' }, { id: 'asc' }],
  });
  const [wh, suppliers, variants, costTypes] = await Promise.all([
    client.warehouse.findMany({ select: { id: true, name: true } }),
    client.supplier.findMany({ select: { id: true, name: true } }),
    client.itemVariant.findMany({ where: { itemId }, select: { id: true, label: true } }),
    client.costType.findMany({ select: { id: true, name: true } }),
  ]);
  const wn = new Map(wh.map((x) => [x.id, x.name])), sn = new Map(suppliers.map((x) => [x.id, x.name])), vn = new Map(variants.map((x) => [x.id, x.label])), tn = new Map(costTypes.map((x) => [x.id, x.name]));
  const nextOf = new Set<string>();
  const seen = new Set<string>();
  for (const b of batches) {
    if (D(b.qtyOnHand).lessThanOrEqualTo(ZERO) || seen.has(b.warehouseId)) continue;
    seen.add(b.warehouseId);
    nextOf.add(b.id);
  }
  return batches.map((b) => {
    const uc = unitCost(b.valueBase.toString(), b.qtyOnHand.toString(), b.costPending);
    return {
      id: b.id, number: b.number, warehouseId: b.warehouseId, warehouseName: wn.get(b.warehouseId) ?? '—', supplierName: b.supplierId ? sn.get(b.supplierId) ?? null : null, kind: b.kind, status: b.status,
      receivedAt: b.receivedAt.toISOString(), ageDays: Math.max(0, Math.floor((now.getTime() - b.fifoAt.getTime()) / DAY)), qtyIn: fixed(D(b.qtyIn), 3), qtyOnHand: fixed(D(b.qtyOnHand), 3),
      unitCost: o.withCost && uc ? fixed(uc, 6) : null, valueBase: o.withCost && !b.costPending ? fixed(D(b.valueBase), 6) : null, costPending: b.costPending, ratePending: b.costLines.some((l) => l.amountBase === null), isNext: nextOf.has(b.id),
      variants: b.variants.map((v) => ({ itemVariantId: v.itemVariantId, label: vn.get(v.itemVariantId) ?? '—', qtyOnHand: fixed(D(v.qtyOnHand), 3) })),
      hasProof: !!b.proofFileId, proofFileId: b.proofFileId, proofNote: b.proofNote, corrections: b.corrections.length,
      costLines: o.withCost ? b.costLines.map((l) => ({ id: l.id, costTypeName: tn.get(l.costTypeId) ?? '—', amount: fixed(D(l.amount), 3), currencyCode: l.currencyCode, commissionAmount: l.commissionAmount ? fixed(D(l.commissionAmount), 3) : null, amountBase: l.amountBase === null ? null : fixed(D(l.amountBase), 6), commissionBase: fixed(D(l.commissionBase ?? '0'), 6), appliesTo: l.appliesTo, day: l.createdAt.toISOString().slice(0, 10) })) : null,
    };
  });
}
