/**
 * «أرسل»: the units leave the sending warehouse oldest lot first, each lot at its own price (the shared `issueFifo`), and their value goes on the road:
 *
 *     TRANSIT ← STOCK_*      (one pair per lot, at the six places the lot carries)
 *
 * The costs typed with it are paid from their wallets in the same moment (`TRANSIT ← WALLET`): capital does not move. A lot with no price yet is refused —
 * a move would hide a price that is still to come. For goods the order system counts, the ISSUE of 02 §3.6 goes first (S13 hooks in here, the state
 * «بانتظار العدّاد» is kept for it).
 */
import { Prisma, type PrismaClient } from '@prisma/client';
import { audit } from '../audit/log';
import { post } from '../ledger/post';
import { D, ZERO, fixed, sum } from '../money/decimal';
import { baseCurrency, todayOf } from '../rates/rates';
import { valueLine } from '../assembly/common';
import { onHandOf } from './figures';
import { StockError } from '../stock/errors';
import { gateIssue, withCounter } from '../links/push/stock-ops';
import { issueFifo } from '../stock/issue';
import { inTx } from '../tx';
import { accountOf, lockTransfer, postTransferCost } from './common';
import type { CostLineInput } from '../stock/cost-lines';
import { assertWarehouseScope } from '../auth/scope';

type Client = PrismaClient | Prisma.TransactionClient;

export async function sendInTx(tx: Prisma.TransactionClient, transferId: string, userId: string, extraCosts: CostLineInput[] = []) {
  const t = await lockTransfer(tx, transferId);
  if (t.status !== 'DRAFT') throw new StockError('NOT_ALLOWED', 'هالنقل مو مسودة — انبعت أو انلغى من قبل');
  await assertWarehouseScope(tx, userId, t.fromWarehouseId, 'send');
  const day = await todayOf(tx);
  const at = new Date();
  const cur = await baseCurrency(tx);
  const ledger: { account: ReturnType<typeof accountOf>; itemId: string; batchId: string; value: ReturnType<typeof valueLine> }[] = [];
  const names = new Map((await tx.item.findMany({ where: { id: { in: t.lines.map((l) => l.itemId) } }, select: { id: true, name: true, kind: true } })).map((i) => [i.id, i]));
  for (const line of t.lines) {
    const item = names.get(line.itemId)!;
    const fromBefore = await onHandOf(tx, t.fromWarehouseId, line.itemId, line.itemVariantId);
    const { pieces } = await issueFifo(tx, {
      warehouseId: t.fromWarehouseId, itemId: line.itemId, itemVariantId: line.itemVariantId, qty: D(line.qtySent).toString(), type: 'TRANSFER_OUT', docType: 'TRANSFER', docId: t.id,
      key: `transfer-out:${t.id}:${line.id}`, at, userId,
    });
    const pending = pieces.find((p) => p.unpriced);
    if (pending) throw new StockError('NOT_ALLOWED', `الدفعة ${pending.batchNumber} من «${item.name}» بدون سعر — سعّرها أول وبعدين انقلها`);
    const batches = await tx.batch.findMany({ where: { id: { in: pieces.map((p) => p.batchId) } }, select: { id: true, fifoAt: true } });
    const fifo = new Map(batches.map((b) => [b.id, b.fifoAt]));
    for (const p of pieces) {
      await tx.transferLot.create({ data: { transferId: t.id, lineId: line.id, sourceBatchId: p.batchId, qty: fixed(p.qty, 3), valueBase: fixed(p.valueBase, 6), fifoAt: fifo.get(p.batchId)! } });
      if (p.valueBase.greaterThan(ZERO)) ledger.push({ account: accountOf(item.kind), itemId: line.itemId, batchId: p.batchId, value: valueLine(p.valueBase) });
    }
    await tx.transferLine.update({ where: { id: line.id }, data: { valueOutBase: fixed(sum(pieces.map((p) => p.valueBase)), 6), fromBefore: fixed(fromBefore, 3) } });
  }
  if (ledger.length > 0) {
    await post(tx, {
      key: `transfer-send:${t.id}`, occurredOn: day, docType: 'TRANSFER', docId: t.id, memo: `${t.number} — إرسال`, createdById: userId,
      lines: ledger.flatMap((x) => [
        { account: 'TRANSIT' as const, amount: x.value.amount, baseAmount: x.value.baseAmount, currencyCode: cur, transferId: t.id, itemId: x.itemId, batchId: x.batchId },
        { account: x.account, amount: `-${x.value.amount}`, baseAmount: `-${x.value.baseAmount}`, currencyCode: cur, warehouseId: t.fromWarehouseId, itemId: x.itemId, batchId: x.batchId },
      ]),
    });
  }
  await gateIssue(tx, { ops: t.lines.map((l) => ({ warehouseId: t.fromWarehouseId, itemId: l.itemId, variantId: l.itemVariantId, qty: D(l.qtySent) })), doc: { type: 'TRANSFER', id: t.id, number: t.number } });
  const draft = (Array.isArray(t.draftCosts) ? t.draftCosts : []) as unknown as CostLineInput[];
  for (const c of [...draft, ...extraCosts]) await postTransferCost(tx, { transferId: t.id, number: t.number, fromWarehouseId: t.fromWarehouseId, phase: 'SEND', line: c, day, userId });
  await tx.transfer.update({ where: { id: t.id }, data: { status: 'SENT', sentAt: at, sentById: userId, draftCosts: Prisma.DbNull } });
  await audit(tx, { userId, action: 'transfer.send', entity: 'Transfer', entityId: t.id, after: { number: t.number, lines: t.lines.length } });
  return { id: t.id, number: t.number };
}

export function sendTransfer(client: Client, transferId: string, userId: string, extraCosts: CostLineInput[] = []) {
  return withCounter(client, { call: 'transfers.send', args: { transferId, userId, extraCosts }, docType: 'TRANSFER', docId: transferId }, () => inTx(client, (tx) => sendInTx(tx, transferId, userId, extraCosts)));
}
