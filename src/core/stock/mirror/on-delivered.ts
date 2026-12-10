/**
 * `stock.delivered`: the pieces reached the customer. Their lots become DELIVERED and the cost is booked: `COGS ← SHIPPED_OUT` (for the profit of each product;
 * cash profit does not read it). A parcel that never got a waybill is shipped here first, so the ERP's shelf agrees with the counter's.
 */
import type { Prisma } from '@prisma/client';
import { D, ZERO } from '../../money/decimal';
import { type LineInput } from '../../ledger/post';
import { baseCurrency } from '../../rates/rates';
import { valueLine } from '../../assembly/common';
import type { HandlerInput } from '../../links/inbox';
import { afterChange } from './after';
import { contextOf, ensureOrder, mirrorCounter, moveLots, openQty, postLots, shipUnits } from './common';

export async function onDelivered(tx: Prisma.TransactionClient, ev: HandlerInput): Promise<void> {
  const c = await contextOf(tx, ev.data, ev.key);
  await ensureOrder(tx, c);
  const q = D(String(c.e.qty));
  const mirror = await tx.counterMirror.findUnique({ where: { warehouseId_itemId_itemVariantId: { warehouseId: c.e.warehouse_id, itemId: c.item.id, itemVariantId: c.variantId ?? '' } } });
  // the counter takes delivered units from shipped, then reserved: its mirror follows
  if ((mirror?.shipped ?? 0) >= c.e.qty) await mirrorCounter(tx, c, { shipped: -c.e.qty });
  else await mirrorCounter(tx, c, { reserved: -c.e.qty });
  const open = await openQty(tx, c.e.order_item_id);
  if (open.lessThan(q)) await shipUnits(tx, c, q.minus(open), 'ship-late');
  const { moved } = await moveLots(tx, { orderItemId: c.e.order_item_id, from: 'SHIPPED', to: 'DELIVERED', qty: q });
  const cur = await baseCurrency(tx);
  const lines: LineInput[] = [];
  for (const lot of moved) {
    const value = D(lot.valueBase);
    if (!value.greaterThan(ZERO)) continue;
    const v = valueLine(value);
    const ref = c.e.order_number ? { orderRef: c.e.order_number } : {};
    lines.push(
      { account: 'COGS', amount: v.amount, baseAmount: v.baseAmount, currencyCode: cur, itemId: lot.itemId, storeId: c.e.store_id, ...ref },
      { account: 'SHIPPED_OUT', amount: `-${v.amount}`, baseAmount: `-${v.baseAmount}`, currencyCode: cur, itemId: lot.itemId, ...ref }
    );
  }
  await postLots(tx, { key: `deliver:${c.evKey}`, orderId: c.e.order_id, memo: `${c.e.order_number ?? c.e.order_id} — تسليم`, lines });
  await afterChange(tx, [c.item.id]);
}
