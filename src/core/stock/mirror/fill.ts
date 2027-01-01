/**
 * «بانتظار دفعة» (02 §3.5): a lot that shipped when the ERP had fewer units than the counter said. The next receipt of that item in that warehouse fills it,
 * at the price of the batch it draws from; a lot that is only partly filled is split, the rest keeps waiting. What left before an opening count waits for nothing
 * (`before-opening.ts`).
 */
import type { Prisma } from '@prisma/client';
import { valueLine } from '../../assembly/common';
import type { LineInput } from '../../ledger/post';
import { D, ZERO, fixed } from '../../money/decimal';
import { round6 } from '../../money/round';
import { baseCurrency } from '../../rates/rates';
import { stockAccount } from '../cost-lines';
import { issueFifo } from '../issue';
import { postLots } from './common';

export async function fillPendingLots(tx: Prisma.TransactionClient, warehouseId: string, itemId: string): Promise<number> {
  const lots = await tx.shipLot.findMany({ where: { warehouseId, itemId, batchId: null, beforeOpening: false, state: { in: ['SHIPPED', 'DELIVERED'] }, qty: { gt: 0 } }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] });
  if (lots.length === 0) return 0;
  const item = await tx.item.findUniqueOrThrow({ where: { id: itemId }, select: { kind: true } });
  const cur = await baseCurrency(tx);
  let filled = 0;
  for (const lot of lots) {
    const out = await issueFifo(tx, { warehouseId, itemId, itemVariantId: lot.itemVariantId, qty: D(lot.qty).toString(), type: 'SHIP', docType: 'ORDER', docId: lot.orderId, key: `fill:${lot.id}`, allowShort: true, userId: null });
    if (out.pieces.length === 0) continue;
    const lines: LineInput[] = [];
    const delivered = lot.state === 'DELIVERED';
    const order = await tx.orderRef.findUnique({ where: { id: lot.orderId }, select: { orderNumber: true, storeId: true } });
    const ref = order?.orderNumber ? { orderRef: order.orderNumber } : {};
    for (const [i, p] of out.pieces.entries()) {
      const unit = p.unpriced || p.qty.isZero() ? null : round6(p.valueBase.dividedBy(p.qty));
      const data = { batchId: p.batchId, qty: fixed(p.qty, 3), unitCostBase: unit === null ? null : fixed(unit, 6), valueBase: fixed(p.valueBase, 6) };
      // the first piece fills the lot itself; every further piece, and what is still missing, is a lot of its own
      if (i === 0) await tx.shipLot.update({ where: { id: lot.id }, data });
      else await tx.shipLot.create({ data: { orderId: lot.orderId, orderItemId: lot.orderItemId, itemId, itemVariantId: lot.itemVariantId, warehouseId, state: lot.state, eventKey: lot.eventKey, createdAt: lot.createdAt, ...data } });
      if (p.valueBase.greaterThan(ZERO)) {
        const v = valueLine(p.valueBase);
        lines.push(
          { account: stockAccount(item.kind), amount: `-${v.amount}`, baseAmount: `-${v.baseAmount}`, currencyCode: cur, warehouseId, itemId, batchId: p.batchId, ...ref },
          delivered
            ? { account: 'COGS', amount: v.amount, baseAmount: v.baseAmount, currencyCode: cur, itemId, ...(order?.storeId ? { storeId: order.storeId } : {}), ...ref }
            : { account: 'SHIPPED_OUT', amount: v.amount, baseAmount: v.baseAmount, currencyCode: cur, itemId, ...ref }
        );
      }
    }
    const short = D(out.shortfall);
    if (short.greaterThan(ZERO)) await tx.shipLot.create({ data: { orderId: lot.orderId, orderItemId: lot.orderItemId, itemId, itemVariantId: lot.itemVariantId, warehouseId, batchId: null, qty: fixed(short, 3), unitCostBase: null, valueBase: '0', state: lot.state, eventKey: lot.eventKey, createdAt: lot.createdAt } });
    await postLots(tx, { key: `fill:${lot.id}`, orderId: lot.orderId, memo: `${order?.orderNumber ?? lot.orderId} — دفعة لقطع مشحونة`, lines });
    filled++;
  }
  return filled;
}
