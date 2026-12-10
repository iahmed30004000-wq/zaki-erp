/**
 * What follows every change of the units on the shelf (02 §3.5–3.6): a receipt is queued for the counter; lots that shipped with no batch are filled by the
 * new units; the reference cost of the product is sent again when its next-sale batch changed.
 */
import type { Prisma } from '@prisma/client';
import { type DocRef, type StockOp, queueStockIn } from '../../links/push/stock-ops';
import { pushReferenceCosts } from '../../links/push/reference-costs';
import { fillPendingLots } from './fill';

/** Units that entered a warehouse (`op` RECEIPT, or CORRECT for a count's surplus). Call it in the transaction of the document, after it is written. */
export async function afterReceipt(tx: Prisma.TransactionClient, p: { op: 'RECEIPT' | 'CORRECT'; ops: StockOp[]; doc: DocRef; idKey: string; fill?: boolean }): Promise<void> {
  await queueStockIn(tx, p);
  if (p.fill !== false) for (const k of new Set(p.ops.map((o) => `${o.warehouseId}|${o.itemId}`))) await fillPendingLots(tx, k.split('|')[0]!, k.split('|')[1]!);
  await pushReferenceCosts(tx, p.ops.map((o) => o.itemId));
}

/** A change that is not a receipt (a shipment, a return): only the reference cost may need to be sent again. */
export async function afterChange(tx: Prisma.TransactionClient, itemIds: string[]): Promise<void> {
  await pushReferenceCosts(tx, itemIds);
}
