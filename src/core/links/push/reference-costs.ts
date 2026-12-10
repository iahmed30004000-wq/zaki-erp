/**
 * `PUT /erp/reference-costs` (02 §10.2, §5.7): the one cost figure the order system keeps for a product — what ONE unit of the batch its next sale will draw
 * from costs, in the currency of the product's store at that day's rate. Sent again whenever that batch changes (a receipt, a shipment, a return); nothing is
 * sent when the figure has not changed since the last message.
 */
import type { Prisma, PrismaClient } from '@prisma/client';
import { D, fixed } from '../../money/decimal';
import { round3 } from '../../money/round';
import { baseCurrency, rateFor, todayOf } from '../../rates/rates';
import { unitCost } from '../../stock/fifo';
import { OMS } from '../contract';
import { enqueue } from '../outbox';
import { counterOn } from './stock-ops';

type Client = PrismaClient | Prisma.TransactionClient;

/** The unit cost, in base currency, of the batch an item's next sale draws from (oldest with a price, in the store's first warehouse that has any). */
export async function nextSaleCost(client: Client, itemId: string, storeId: string): Promise<string | null> {
  const links = await client.storeWarehouseLink.findMany({ where: { storeId }, orderBy: { priority: 'asc' }, select: { warehouseId: true } });
  const order = links.map((l) => l.warehouseId);
  const heads = await client.batch.findMany({ where: { itemId, qtyOnHand: { gt: 0 }, costPending: false, ...(order.length ? { warehouseId: { in: order } } : {}) }, orderBy: [{ fifoAt: 'asc' }, { receivedAt: 'asc' }, { id: 'asc' }] });
  if (heads.length === 0) return null;
  const first = order.map((w) => heads.find((b) => b.warehouseId === w)).find(Boolean) ?? heads[0]!;
  const u = unitCost(first.valueBase.toString(), first.qtyOnHand.toString());
  return u ? fixed(u, 6) : null;
}

export async function pushReferenceCosts(client: Client, itemIds: string[]): Promise<number> {
  if (itemIds.length === 0 || !(await counterOn(client))) return 0;
  const links = await client.productLink.findMany({ where: { itemId: { in: [...new Set(itemIds)] } } });
  const base = await baseCurrency(client);
  const day = await todayOf(client);
  let sent = 0;
  for (const l of links) {
    const store = await client.storeMirror.findUnique({ where: { id: l.omsStoreId }, select: { currencyCode: true } });
    if (!store) continue;
    const baseCost = await nextSaleCost(client, l.itemId, l.omsStoreId);
    if (!baseCost) continue;
    const rate = store.currencyCode === base ? D('1') : (await rateFor(client, day, store.currencyCode))?.rate;
    if (!rate || rate.isZero()) continue;
    const amount = fixed(round3(D(baseCost).dividedBy(rate)), 3);
    const orderingKey = `refcost:${l.omsProductId}`;
    const last = await client.outbox.findFirst({ where: { target: OMS, orderingKey }, orderBy: { createdAt: 'desc' }, select: { body: true } });
    const prev = (last?.body as { items?: { amount?: string; currency?: string }[] } | null)?.items?.[0];
    if (prev?.amount === amount && prev.currency === store.currencyCode) continue;
    await enqueue(client, { target: OMS, method: 'PUT', path: 'api/v1/erp/reference-costs', orderingKey, body: { items: [{ product_id: l.omsProductId, amount, currency: store.currencyCode }] } });
    sent++;
  }
  return sent;
}
