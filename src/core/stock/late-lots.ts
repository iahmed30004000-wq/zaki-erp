/**
 * Units that SHIPPED before their batch had a price (switch `stock.valueShippedLotsAtLatePrice`, off by default).
 *
 * A lot of an order that left from a batch «بدون سعر» was written with no cost. When the first price arrives, the share of the units that already left is booked as a price difference
 * (`EXPENSE ← STOCK`, `settleFirstPrice`) and the lot stays at no cost for ever: a return of it puts the units back worth nothing, a delivered order shows no cost of goods.
 *
 * ON: after that, the share that belongs to the order lots (shipped or delivered) moves from the price-difference expense to where it belongs, and the lot learns its cost:
 *
 *     SHIPPED_OUT ← EXPENSE (price difference)      for a lot still on the road
 *     COGS        ← EXPENSE (price difference)      for a delivered lot
 *
 * The units an assembly order took, a damage or a loss keep their share in the price difference (their own rules). Nothing is deleted or edited but the lot's own figures (no cost → its cost).
 */
import type { Prisma } from '@prisma/client';
import { valueLine } from '../assembly/common';
import { type LineInput, post } from '../ledger/post';
import { type Dec, D, ZERO, fixed } from '../money/decimal';
import { round3, round6 } from '../money/round';
import { baseCurrency } from '../rates/rates';
import { getSetting } from '../settings/settings';

export async function valueShippedLots(
  tx: Prisma.TransactionClient,
  a: { batch: { id: string; itemId: string; warehouseId: string; number: string; qtyIn: Dec | string | { toString(): string } }; total: Dec; booked: Dec; day: string; userId: string | null }
): Promise<Dec> {
  if (!(await getSetting(tx, 'stock.valueShippedLotsAtLatePrice')) || !a.booked.greaterThan(ZERO)) return ZERO;
  const lots = await tx.shipLot.findMany({
    where: { batchId: a.batch.id, state: { in: ['SHIPPED', 'DELIVERED'] }, unitCostBase: null, qty: { gt: 0 } },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
  });
  if (lots.length === 0) return ZERO;
  const name = await getSetting(tx, 'stock.priceDifferenceType');
  const type = await tx.expenseType.findFirst({ where: { name, isActive: true } });
  if (!type) return ZERO; // `bookDifference` already refused the whole pricing when the type is missing
  const qtyIn = D(a.batch.qtyIn.toString());
  const cur = await baseCurrency(tx);
  const refs = new Map((await tx.orderRef.findMany({ where: { id: { in: [...new Set(lots.map((l) => l.orderId))] } }, select: { id: true, orderNumber: true, storeId: true } })).map((o) => [o.id, o]));
  let left = a.booked; // what the price difference holds for units that left, minus assembly: never move more than that
  const lines: LineInput[] = [];
  let moved: Dec = ZERO;
  for (const lot of lots) {
    // a delivery or a return may move the lot while we work: take it only if it is still as we read it (else it keeps no cost, its share stays in the price difference)
    const claimed = await tx.shipLot.updateMany({ where: { id: lot.id, state: lot.state, unitCostBase: null }, data: { unitCostBase: '0' } });
    if (claimed.count === 0) continue;
    let share = round3(a.total.times(D(lot.qty)).dividedBy(qtyIn)); // the clamp below may price the last lots a little low; the rounding drift stays in the price difference
    if (share.greaterThan(left)) share = left;
    if (!share.greaterThan(ZERO)) {
      await tx.shipLot.update({ where: { id: lot.id }, data: { unitCostBase: null } });
      continue;
    }
    left = left.minus(share);
    moved = moved.plus(share);
    const v = valueLine(share);
    const neg = valueLine(share.negated());
    const ref = refs.get(lot.orderId);
    const tag = { itemId: lot.itemId, ...(ref ? { orderRef: ref.orderNumber ?? ref.id } : {}) };
    lines.push(
      { account: 'EXPENSE', amount: neg.amount, baseAmount: neg.baseAmount, currencyCode: cur, expenseTypeId: type.id, itemId: a.batch.itemId, batchId: a.batch.id, warehouseId: a.batch.warehouseId },
      lot.state === 'DELIVERED' ? { account: 'COGS', amount: v.amount, baseAmount: v.baseAmount, currencyCode: cur, ...(ref?.storeId ? { storeId: ref.storeId } : {}), ...tag } : { account: 'SHIPPED_OUT', amount: v.amount, baseAmount: v.baseAmount, currencyCode: cur, ...tag }
    );
    await tx.shipLot.update({ where: { id: lot.id }, data: { unitCostBase: fixed(round6(share.dividedBy(D(lot.qty))), 6), valueBase: fixed(share, 6) } });
  }
  if (lines.length === 0) return ZERO;
  await post(tx, { key: `batch-price-lots:${a.batch.id}`, occurredOn: a.day, docType: 'BATCH', docId: a.batch.id, memo: `${a.batch.number} — كلفة قطع طلعت على طلبات`, createdById: a.userId, lines });
  return moved;
}
