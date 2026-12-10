/** `stock.unshipped`: the parcel came back off the trolley. The newest lots of that order line go back to the very batches they left, at the value they left with. */
import type { Prisma } from '@prisma/client';
import { D } from '../../money/decimal';
import type { HandlerInput } from '../../links/inbox';
import { afterChange } from './after';
import { contextOf, ensureOrder, mirrorCounter, moveLots, postLots, putBack } from './common';

export async function onUnshipped(tx: Prisma.TransactionClient, ev: HandlerInput): Promise<void> {
  const c = await contextOf(tx, ev.data, ev.key);
  await ensureOrder(tx, c);
  await mirrorCounter(tx, c, { reserved: c.e.qty, shipped: -c.e.qty });
  const { moved } = await moveLots(tx, { orderItemId: c.e.order_item_id, from: 'SHIPPED', to: 'UNSHIPPED', qty: D(String(c.e.qty)), newestFirst: true });
  const lines = [];
  for (const lot of moved) lines.push(...(await putBack(tx, lot, c, 'UNSHIP')));
  await postLots(tx, { key: `unship:${c.evKey}`, orderId: c.e.order_id, memo: `${c.e.order_number ?? c.e.order_id} — تراجع شحن`, lines });
  await afterChange(tx, [c.item.id]);
}
