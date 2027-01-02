/** `stock.unshipped`: the parcel came back off the trolley. The newest lots of that order line go back to the very batches they left, at the value they left with.
 * Units that left before the opening count were not in it: back on the shelf, they arrive as a batch of their own. */
import type { Prisma } from '@prisma/client';
import { D } from '../../money/decimal';
import type { HandlerInput } from '../../links/inbox';
import { afterChange } from './after';
import { inTheCount, leftBeforeCount } from './before-opening';
import { contextOf, ensureOrder, mirrorCounter, moveLots, postLots, putBack } from './common';
import { newReturnBatch } from './on-return';

export async function onUnshipped(tx: Prisma.TransactionClient, ev: HandlerInput): Promise<void> {
  const c = await contextOf(tx, ev);
  await ensureOrder(tx, c);
  await mirrorCounter(tx, c, { reserved: c.e.qty, shipped: -c.e.qty });
  const { moved } = await moveLots(tx, { orderItemId: c.e.order_item_id, from: 'SHIPPED', to: 'UNSHIPPED', qty: D(String(c.e.qty)), newestFirst: true });
  const lines = [];
  for (const lot of moved) {
    if (lot.batchId) lines.push(...(await putBack(tx, lot, c, 'UNSHIP')));
    else if ((await leftBeforeCount(tx, lot)) && !(await inTheCount(tx, lot.warehouseId, lot.itemId, c.receivedAt))) lines.push(...(await newReturnBatch(tx, lot, c, lot.warehouseId)));
  }
  await postLots(tx, { key: `unship:${c.evKey}`, orderId: c.e.order_id, memo: `${c.e.order_number ?? c.e.order_id} — تراجع شحن`, lines });
  await afterChange(tx, [c.item.id]);
}
