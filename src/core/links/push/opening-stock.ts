/**
 * The first counter fill of an item that has just been tied to a product of the order system for the FIRST time.
 *
 * Until it is tied, nothing about the item reaches the counter (`sellableOps` drops it), so the units it already holds in the ERP are unknown to the order system: it would
 * show «0 متاح» until a count or the nightly reconciliation noticed. Tying it queues ONE RECEIPT per warehouse and colour for what is on hand now, in the transaction of the link.
 * A later tie of the same item to another product (another store) pushes nothing: the counter is per warehouse and item, and already holds the units.
 * Nothing runs unless the counters are on for the link (`counterOn`), and the message key is the item's, so a replay queues once.
 */
import type { Prisma, PrismaClient } from '@prisma/client';
import { type Dec, D, ZERO } from '../../money/decimal';
import { type StockOp, queueStockIn } from './stock-ops';

type Client = PrismaClient | Prisma.TransactionClient;

export async function pushOpeningStock(client: Client, itemId: string): Promise<number> {
  const batches = await client.batch.findMany({ where: { itemId, qtyOnHand: { gt: 0 } }, select: { warehouseId: true, qtyOnHand: true, variants: { select: { itemVariantId: true, qtyOnHand: true } } } });
  const sums = new Map<string, StockOp>();
  const add = (warehouseId: string, variantId: string | null, qty: Dec) => {
    if (!qty.greaterThan(ZERO)) return;
    const k = `${warehouseId}|${variantId ?? ''}`;
    const prev = sums.get(k);
    sums.set(k, prev ? { ...prev, qty: prev.qty.plus(qty) } : { warehouseId, itemId, variantId, qty });
  };
  for (const b of batches) {
    if (b.variants.length === 0) add(b.warehouseId, null, D(b.qtyOnHand));
    else for (const v of b.variants) add(b.warehouseId, v.itemVariantId, D(v.qtyOnHand));
  }
  if (sums.size === 0) return 0;
  return queueStockIn(client, { op: 'RECEIPT', ops: [...sums.values()], doc: { type: 'LINK', id: itemId, number: 'ربط الصنف' }, idKey: `link:${itemId}` });
}
