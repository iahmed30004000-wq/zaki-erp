/**
 * «ألغِ النقل». A draft just stops. One that is on the road puts every lot back where it came from — the same batches, the same quantities, the same
 * value — and the journal of the sending and of each cost is reversed (the wallets get their money back as «عكس», nothing is edited). After the receiving
 * there is nothing to cancel: the goods are batches of the other warehouse now.
 */
import type { Prisma, PrismaClient } from '@prisma/client';
import { audit } from '../audit/log';
import { reverse } from '../ledger/reverse';
import { D, fixed } from '../money/decimal';
import { StockError } from '../stock/errors';
import { afterReceipt } from '../stock/mirror/after';
import { writeMove } from '../stock/moves';
import { inTx } from '../tx';
import { lockTransfer } from './common';
import { assertWarehouseScope } from '../auth/scope';

type Client = PrismaClient | Prisma.TransactionClient;

export function cancelTransfer(client: Client, transferId: string, userId: string) {
  return inTx(client, async (tx) => {
    const t = await lockTransfer(tx, transferId);
    await assertWarehouseScope(tx, userId, t.fromWarehouseId, 'send');
    if (t.status === 'DRAFT') {
      await tx.transfer.update({ where: { id: t.id }, data: { status: 'CANCELLED', cancelledAt: new Date() } });
      await audit(tx, { userId, action: 'transfer.cancel', entity: 'Transfer', entityId: t.id, after: { number: t.number, was: 'DRAFT' } });
      return { id: t.id, number: t.number, restored: 0 };
    }
    if (t.status !== 'SENT') throw new StockError('NOT_ALLOWED', 'هالنقل وصل أو انلغى — ما بينلغى هلّق');
    const lots = await tx.transferLot.findMany({ where: { transferId: t.id }, orderBy: { id: 'asc' } });
    const lines = new Map(t.lines.map((l) => [l.id, l]));
    for (const l of lots) {
      const line = lines.get(l.lineId)!;
      await tx.$executeRaw`SELECT id FROM batch WHERE id = ${l.sourceBatchId} FOR UPDATE`;
      const b = await tx.batch.findUniqueOrThrow({ where: { id: l.sourceBatchId } });
      await tx.batch.update({ where: { id: b.id }, data: { qtyOnHand: fixed(D(b.qtyOnHand).plus(D(l.qty)), 3), valueBase: fixed(D(b.valueBase).plus(D(l.valueBase)), 6), status: b.status === 'CLOSED' ? 'OPEN' : b.status } });
      if (line.itemVariantId) {
        const v = await tx.batchVariantQty.findUniqueOrThrow({ where: { batchId_itemVariantId: { batchId: b.id, itemVariantId: line.itemVariantId } } });
        await tx.batchVariantQty.update({ where: { id: v.id }, data: { qtyOnHand: fixed(D(v.qtyOnHand).plus(D(l.qty)), 3) } });
      }
      await writeMove(tx, { at: new Date(), warehouseId: t.fromWarehouseId, itemId: line.itemId, itemVariantId: line.itemVariantId, batchId: b.id, type: 'TRANSFER_BACK', qty: D(l.qty), valueBase: D(l.valueBase), docType: 'TRANSFER', docId: t.id, key: `transfer-back:${l.id}`, userId });
    }
    await afterReceipt(tx, { op: 'RECEIPT', ops: lots.map((l) => ({ warehouseId: t.fromWarehouseId, itemId: lines.get(l.lineId)!.itemId, variantId: lines.get(l.lineId)!.itemVariantId, qty: D(l.qty) })), doc: { type: 'TRANSFER', id: t.id, number: t.number }, idKey: `back:${t.id}` });
    const sent = await tx.journalEntry.findUnique({ where: { key: `transfer-send:${t.id}` } });
    if (sent) await reverse(tx, sent.id, `${t.number} — انلغى قبل الوصول`, { userId });
    for (const c of t.costs) if (c.journalEntryId) await reverse(tx, c.journalEntryId, `${t.number} — انلغى قبل الوصول`, { userId });
    await tx.transfer.update({ where: { id: t.id }, data: { status: 'CANCELLED', cancelledAt: new Date() } });
    await audit(tx, { userId, action: 'transfer.cancel', entity: 'Transfer', entityId: t.id, after: { number: t.number, was: 'SENT', lots: lots.length, costs: t.costs.length } });
    return { id: t.id, number: t.number, restored: lots.length };
  });
}
