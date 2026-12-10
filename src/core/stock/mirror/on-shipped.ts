/**
 * `stock.shipped`: the order's parcel left the shelf. The oldest batches of that warehouse and item give the units, each at its own price; one `ShipLot` per
 * batch touched; the journal `SHIPPED_OUT ← STOCK_*` takes the goods out of capital (they come back as cash). A shortage becomes a lot with no batch.
 */
import type { Prisma } from '@prisma/client';
import { D } from '../../money/decimal';
import type { HandlerInput } from '../../links/inbox';
import { afterChange } from './after';
import { contextOf, ensureOrder, mirrorCounter, shipUnits } from './common';

export async function onShipped(tx: Prisma.TransactionClient, ev: HandlerInput): Promise<void> {
  const c = await contextOf(tx, ev.data, ev.key);
  await ensureOrder(tx, c);
  await mirrorCounter(tx, c, { reserved: -c.e.qty, shipped: c.e.qty });
  if (await tx.shipLot.findFirst({ where: { eventKey: c.evKey, orderItemId: c.e.order_item_id }, select: { id: true } })) return;
  await shipUnits(tx, c, D(String(c.e.qty)), 'ship');
  await afterChange(tx, [c.item.id]);
}
