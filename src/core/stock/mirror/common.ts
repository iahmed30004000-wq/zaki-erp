/**
 * What the events of the order system do to the ERP's stock (02 §3.5), the shared pieces: reading an event, the order's rows, the counter's mirror, the
 * lots that left on an order (`ShipLot`) and the journal of their moves. One lot is the units of one order line that came out of one batch at its own price.
 */
import type { Prisma, ShipLot } from '@prisma/client';
import { z } from 'zod';
import { valueLine } from '../../assembly/common';
import type { HandlerInput } from '../../links/inbox';
import { type LineInput, post } from '../../ledger/post';
import { type Dec, D, ZERO, fixed, sum } from '../../money/decimal';
import { round6 } from '../../money/round';
import { baseCurrency, todayOf } from '../../rates/rates';
import { stockAccount } from '../cost-lines';
import { StockError } from '../errors';
import { takeValue } from '../fifo';
import { issueFifo } from '../issue';
import { writeMove } from '../moves';
import { inTheCount, openedAt } from './before-opening';

export const stockEventData = z
  .object({
    order_id: z.string().min(1),
    order_number: z.string().nullable().optional(),
    store_id: z.string().min(1),
    order_item_id: z.string().min(1),
    warehouse_id: z.string().min(1),
    item_key: z.string().min(1),
    variant_key: z.string(),
    qty: z.number().int().positive(),
    counter_seq: z.number().int().nonnegative(),
  })
  .passthrough();
export type StockEvt = z.infer<typeof stockEventData>;

export interface Ctx {
  e: StockEvt;
  /** The inbox key of the event: every row written for it is keyed by it, so a replay writes nothing. */
  evKey: string;
  item: { id: string; kind: string; name: string };
  variantId: string | null;
  receivedAt?: Date;
}

/** Finds the item and the warehouse the event names. An unknown one stops the line (the owner sees it): the ERP never guesses a stock row. */
export async function contextOf(tx: Prisma.TransactionClient, ev: HandlerInput): Promise<Ctx> {
  const e = stockEventData.parse(ev.data);
  const item = await tx.item.findUnique({ where: { id: e.item_key }, select: { id: true, kind: true, name: true, hasVariants: true } });
  if (!item) throw new StockError('NOT_FOUND', `الصنف ${e.item_key} مو عندنا`);
  if (!(await tx.warehouse.findUnique({ where: { id: e.warehouse_id }, select: { id: true } }))) throw new StockError('NOT_FOUND', `المخزن ${e.warehouse_id} مو عندنا`);
  const variantId = e.variant_key.trim() || null;
  if (variantId && !(await tx.itemVariant.findFirst({ where: { id: variantId, itemId: item.id }, select: { id: true } }))) throw new StockError('NOT_FOUND', `اللون أو المقاس ${variantId} مو عندنا`);
  return { e, evKey: ev.key, item, variantId, receivedAt: ev.receivedAt };
}

/** The order and its line, created the first time an event names them (S14 fills the facts). Ids, a number and a store only. Says whether the line was known. */
export async function ensureOrder(tx: Prisma.TransactionClient, c: Ctx): Promise<boolean> {
  const { e } = c;
  const known = !!(await tx.orderLineRef.findUnique({ where: { id: e.order_item_id }, select: { id: true } }));
  await tx.orderRef.upsert({ where: { id: e.order_id }, create: { id: e.order_id, orderNumber: e.order_number ?? null, storeId: e.store_id }, update: {} });
  await tx.orderLineRef.upsert({
    where: { id: e.order_item_id },
    create: { id: e.order_item_id, orderId: e.order_id, itemId: c.item.id, itemVariantId: c.variantId, warehouseId: e.warehouse_id, pieces: e.qty },
    update: {},
  });
  return known;
}

/** The counter's own numbers for the row, as its events say them (for the nightly check). Never below zero. */
export async function mirrorCounter(tx: Prisma.TransactionClient, c: Ctx, d: { reserved?: number; shipped?: number }, warehouseId = c.e.warehouse_id): Promise<void> {
  const where = { warehouseId_itemId_itemVariantId: { warehouseId, itemId: c.item.id, itemVariantId: c.variantId ?? '' } };
  const row = await tx.counterMirror.findUnique({ where });
  const reserved = Math.max(0, (row?.reserved ?? 0) + (d.reserved ?? 0));
  const shipped = Math.max(0, (row?.shipped ?? 0) + (d.shipped ?? 0));
  const lastSeq = BigInt(Math.max(c.e.counter_seq, Number.parseInt(String(row?.lastSeq ?? 0), 10)));
  await tx.counterMirror.upsert({
    where,
    create: { warehouseId, itemId: c.item.id, itemVariantId: c.variantId ?? '', reserved, shipped, lastSeq },
    update: { reserved, shipped, lastSeq },
  });
}

/** One balanced entry for a move of lots. `lines` are pairs already signed; nothing is posted for a value of zero. */
export async function postLots(tx: Prisma.TransactionClient, p: { key: string; orderId: string; memo: string; lines: LineInput[] }): Promise<void> {
  if (p.lines.length === 0) return;
  await post(tx, { key: p.key, occurredOn: await todayOf(tx), docType: 'ORDER', docId: p.orderId, memo: p.memo, createdById: null, lines: p.lines });
}

/** The two lines of one lot moving between the stock and «مشحون» (`toShipped`: the stock gives and «مشحون» receives; otherwise the other way). */
export async function stockPair(tx: Prisma.TransactionClient, lot: Pick<ShipLot, 'itemId' | 'warehouseId' | 'batchId'>, kind: string, value: Dec, orderRef: string | null, toShipped: boolean): Promise<LineInput[]> {
  if (!value.greaterThan(ZERO) || !lot.batchId) return [];
  const cur = await baseCurrency(tx);
  const v = valueLine(value);
  const neg = (s: string) => `-${s}`;
  const stock: LineInput = { account: stockAccount(kind), amount: toShipped ? neg(v.amount) : v.amount, baseAmount: toShipped ? neg(v.baseAmount) : v.baseAmount, currencyCode: cur, warehouseId: lot.warehouseId, itemId: lot.itemId, batchId: lot.batchId, ...(orderRef ? { orderRef } : {}) };
  const shipped: LineInput = { account: 'SHIPPED_OUT', amount: toShipped ? v.amount : neg(v.amount), baseAmount: toShipped ? v.baseAmount : neg(v.baseAmount), currencyCode: cur, itemId: lot.itemId, ...(orderRef ? { orderRef } : {}) };
  return [shipped, stock];
}

/** Units that left before the opening count: a lot with no batch that none will fill (`before-opening.ts`). */
async function unbookedLot(tx: Prisma.TransactionClient, c: Ctx, qty: Dec): Promise<ShipLot> {
  const { e } = c;
  return tx.shipLot.create({
    data: { orderId: e.order_id, orderItemId: e.order_item_id, itemId: c.item.id, itemVariantId: c.variantId, warehouseId: e.warehouse_id, state: 'SHIPPED', eventKey: c.evKey, batchId: null, qty: fixed(qty, 3), unitCostBase: null, valueBase: '0', beforeOpening: true },
  });
}

/**
 * Units a delivery or a return speaks of that were never seen leaving. A line seen being held was handed over with no waybill: it leaves the shelf now. A line nobody
 * told us about, in a warehouse that was counted, left before the link was on, so it was not on the shelf at the count: nothing is taken for it.
 */
export async function shipLate(tx: Prisma.TransactionClient, c: Ctx, qty: Dec, known: boolean): Promise<ShipLot[]> {
  if (!known && (await openedAt(tx, c.e.warehouse_id, c.item.id))) return [await unbookedLot(tx, c, qty)];
  return shipUnits(tx, c, qty, 'ship-late');
}

/** Units that leave the shelf on an order, oldest batch first, each at its own price. What the ERP does not have becomes a lot with no batch («بانتظار دفعة»). */
export async function shipUnits(tx: Prisma.TransactionClient, c: Ctx, qty: Dec, tag: string): Promise<ShipLot[]> {
  const { e } = c;
  if (await inTheCount(tx, e.warehouse_id, c.item.id, c.receivedAt)) return [await unbookedLot(tx, c, qty)];
  const out = await issueFifo(tx, {
    warehouseId: e.warehouse_id, itemId: c.item.id, itemVariantId: c.variantId, qty: qty.toString(), type: 'SHIP', docType: 'ORDER', docId: e.order_id, orderRef: e.order_number ?? null,
    key: `${tag}:${c.evKey}`, allowShort: true, userId: null,
  });
  const lots: ShipLot[] = [];
  const base = { orderId: e.order_id, orderItemId: e.order_item_id, itemId: c.item.id, itemVariantId: c.variantId, warehouseId: e.warehouse_id, state: 'SHIPPED', eventKey: c.evKey };
  const lines: LineInput[] = [];
  for (const p of out.pieces) {
    const unit = p.unpriced || p.qty.isZero() ? null : round6(p.valueBase.dividedBy(p.qty));
    const lot = await tx.shipLot.create({ data: { ...base, batchId: p.batchId, qty: fixed(p.qty, 3), unitCostBase: unit === null ? null : fixed(unit, 6), valueBase: fixed(p.valueBase, 6) } });
    lots.push(lot);
    lines.push(...(await stockPair(tx, lot, c.item.kind, p.valueBase, e.order_number ?? null, true)));
  }
  const short = D(out.shortfall);
  if (short.greaterThan(ZERO)) lots.push(await tx.shipLot.create({ data: { ...base, batchId: null, qty: fixed(short, 3), unitCostBase: null, valueBase: '0' } }));
  await postLots(tx, { key: `${tag}:${c.evKey}`, orderId: e.order_id, memo: `${e.order_number ?? e.order_id} — شحن`, lines });
  return lots;
}

/** The part of a lot that takes a new state: the lot itself when all of it moves, else a new row holding the part and the value share. */
export async function splitLot(tx: Prisma.TransactionClient, lot: ShipLot, q: Dec, state: string, patch: Partial<Pick<ShipLot, 'damageOrderId'>> = {}): Promise<ShipLot> {
  if (q.greaterThanOrEqualTo(D(lot.qty))) return tx.shipLot.update({ where: { id: lot.id }, data: { state, ...patch } });
  const v = takeValue(lot.valueBase, lot.qty, q);
  await tx.shipLot.update({ where: { id: lot.id }, data: { qty: fixed(D(lot.qty).minus(q), 3), valueBase: fixed(D(lot.valueBase).minus(v), 6) } });
  return tx.shipLot.create({
    data: { orderId: lot.orderId, orderItemId: lot.orderItemId, itemId: lot.itemId, itemVariantId: lot.itemVariantId, warehouseId: lot.warehouseId, batchId: lot.batchId, qty: fixed(q, 3), unitCostBase: lot.unitCostBase, valueBase: fixed(v, 6), state, eventKey: lot.eventKey, beforeOpening: lot.beforeOpening, createdAt: lot.createdAt, ...patch },
  });
}

/** The lots of one order line in a state, moved to another state for `qty` units (oldest first, or newest first for an undo). Returns what moved and what was missing. */
export async function moveLots(tx: Prisma.TransactionClient, p: { orderItemId: string; from: string; to: string; qty: Dec; newestFirst?: boolean; patch?: Partial<Pick<ShipLot, 'damageOrderId'>> }): Promise<{ moved: ShipLot[]; missing: Dec }> {
  const lots = await tx.shipLot.findMany({ where: { orderItemId: p.orderItemId, state: p.from }, orderBy: [{ createdAt: p.newestFirst ? 'desc' : 'asc' }, { id: p.newestFirst ? 'desc' : 'asc' }] });
  let left = p.qty;
  const moved: ShipLot[] = [];
  for (const lot of lots) {
    if (!left.greaterThan(ZERO)) break;
    const take = left.lessThan(D(lot.qty)) ? left : D(lot.qty);
    moved.push(await splitLot(tx, lot, take, p.to, p.patch));
    left = left.minus(take);
  }
  return { moved, missing: left.greaterThan(ZERO) ? left : ZERO };
}

export const openQty = async (tx: Prisma.TransactionClient, orderItemId: string): Promise<Dec> =>
  sum((await tx.shipLot.findMany({ where: { orderItemId, state: 'SHIPPED' }, select: { qty: true } })).map((l) => D(l.qty)));

/** A lot's units go back into the batch they came from, at the value they left with (a batch closed at zero opens again). */
export async function putBack(tx: Prisma.TransactionClient, lot: ShipLot, c: Ctx, type: string): Promise<LineInput[]> {
  if (!lot.batchId) return [];
  await tx.$executeRaw`SELECT id FROM batch WHERE id = ${lot.batchId} FOR UPDATE`;
  const b = await tx.batch.findUniqueOrThrow({ where: { id: lot.batchId } });
  await tx.batch.update({ where: { id: b.id }, data: { qtyOnHand: fixed(D(b.qtyOnHand).plus(D(lot.qty)), 3), valueBase: fixed(D(b.valueBase).plus(D(lot.valueBase)), 6), status: b.status === 'CLOSED' ? 'OPEN' : b.status } });
  if (lot.itemVariantId) {
    const v = await tx.batchVariantQty.findUnique({ where: { batchId_itemVariantId: { batchId: b.id, itemVariantId: lot.itemVariantId } } });
    if (v) await tx.batchVariantQty.update({ where: { id: v.id }, data: { qtyOnHand: fixed(D(v.qtyOnHand).plus(D(lot.qty)), 3) } });
    else await tx.batchVariantQty.create({ data: { batchId: b.id, itemVariantId: lot.itemVariantId, qtyIn: fixed(D(lot.qty), 3), qtyOnHand: fixed(D(lot.qty), 3) } });
  }
  await writeMove(tx, { at: new Date(), warehouseId: lot.warehouseId, itemId: lot.itemId, itemVariantId: lot.itemVariantId, batchId: b.id, type, qty: D(lot.qty), valueBase: D(lot.valueBase), docType: 'ORDER', docId: lot.orderId, orderRef: c.e.order_number ?? null, key: `${type.toLowerCase()}:${c.evKey}:${lot.id}`, userId: null });
  return stockPair(tx, lot, c.item.kind, D(lot.valueBase), c.e.order_number ?? null, false);
}

