/** A batch that a count creates (OPENING or ADJUSTMENT): its row, its colour/size quantity and its stock move. The ledger entry is the caller's. */
import type { Prisma } from '@prisma/client';
import { type Dec, fixed } from '../money/decimal';
import { getSetting } from '../settings/settings';
import { afterReceipt } from '../stock/mirror/after';
import { writeMove } from '../stock/moves';

export interface NewCountBatch {
  kind: 'OPENING' | 'ADJUSTMENT';
  itemId: string;
  itemVariantId: string | null;
  warehouseId: string;
  qty: Dec;
  value: Dec;
  /** The age the batch takes («oldest first»). */
  at: Date;
  costPending: boolean;
  note: string;
  moveType: 'OPENING' | 'COUNT';
  docId: string;
  userId: string;
}

export async function createCountBatch(tx: Prisma.TransactionClient, b: NewCountBatch) {
  const [{ n }] = await tx.$queryRaw<{ n: bigint }[]>`SELECT nextval('batch_number_seq') AS n`;
  const number = `${await getSetting(tx, 'stock.batchPrefix')}${String(n).padStart(6, '0')}`;
  const batch = await tx.batch.create({
    data: {
      number, itemId: b.itemId, warehouseId: b.warehouseId, kind: b.kind, status: 'OPEN', receivedAt: b.at, fifoAt: b.at, qtyIn: fixed(b.qty, 3), qtyOnHand: fixed(b.qty, 3), valueBase: fixed(b.value, 6),
      note: b.note, costPending: b.costPending, createdById: b.userId,
    },
  });
  if (b.itemVariantId) await tx.batchVariantQty.create({ data: { batchId: batch.id, itemVariantId: b.itemVariantId, qtyIn: fixed(b.qty, 3), qtyOnHand: fixed(b.qty, 3) } });
  await writeMove(tx, { at: b.at, warehouseId: b.warehouseId, itemId: b.itemId, itemVariantId: b.itemVariantId, batchId: batch.id, type: b.moveType, qty: b.qty, valueBase: b.value, docType: 'COUNT', docId: b.docId, key: `count-in:${b.docId}:${batch.id}`, userId: b.userId });
  await afterReceipt(tx, { op: b.kind === 'OPENING' ? 'RECEIPT' : 'CORRECT', ops: [{ warehouseId: b.warehouseId, itemId: b.itemId, variantId: b.itemVariantId, qty: b.qty }], doc: { type: 'COUNT', id: b.docId, number }, idKey: batch.id });
  return batch;
}
