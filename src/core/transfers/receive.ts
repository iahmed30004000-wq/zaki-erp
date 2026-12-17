/**
 * «استلمت» by count (02 §4.6). The receiver types what she counted, line by line, and is never shown what was sent. Each lot that left becomes its own
 * arrival batch in the receiving warehouse: it keeps the lot's age (`fifoAt`, moving goods never makes them new) and its own price, so nothing blends with
 * what was already there. The costs of the transfer land on the units that arrived, and only on them:
 *
 *     unit cost in = (value out × received ÷ sent + costs) ÷ received
 *
 * Journal `STOCK_* ← TRANSIT` for exactly what each arrival batch holds. A shortfall leaves the value of the missing units in TRANSIT («بالطريق») until the
 * damage document of S11 (opened here, waiting for a second person) decides what it was; the line keeps both numbers. More than was sent is refused.
 */
import type { Prisma, PrismaClient } from '@prisma/client';
import { audit } from '../audit/log';
import { openShortfalls } from '../damage/shortfall';
import { valueLine } from '../assembly/common';
import { post } from '../ledger/post';
import { type Dec, D, ZERO, fixed, sum } from '../money/decimal';
import { round6 } from '../money/round';
import { split } from '../money/split';
import { baseCurrency, todayOf } from '../rates/rates';
import { getSetting } from '../settings/settings';
import { type CostLineInput } from '../stock/cost-lines';
import { StockError } from '../stock/errors';
import { afterReceipt } from '../stock/mirror/after';
import { writeMove } from '../stock/moves';
import { inTx } from '../tx';
import { assertAmount } from '../wallets/dates';
import { accountOf, lockTransfer, postTransferCost } from './common';
import { onHandOf } from './figures';
import { assertWarehouseScope } from '../auth/scope';

type Client = PrismaClient | Prisma.TransactionClient;

export interface ReceiveCounts {
  transferId: string;
  /** What she counted, per line (a colour or size is its own line). Every line needs a number; zero is a number. */
  counts: { lineId: string; qty: string }[];
  /** Costs typed with the receiving (paid from a wallet, landed on the arrived units). */
  costs?: CostLineInput[];
}

export function receiveTransfer(client: Client, input: ReceiveCounts, userId: string) {
  return inTx(client, async (tx) => {
    const t = await lockTransfer(tx, input.transferId);
    if (t.status !== 'SENT') throw new StockError('NOT_ALLOWED', 'هالنقل مو بالطريق — ما بينستلم');
    await assertWarehouseScope(tx, userId, t.toWarehouseId, 'receive');
    const lots = await tx.transferLot.findMany({ where: { transferId: t.id }, orderBy: [{ fifoAt: 'asc' }, { id: 'asc' }] });
    const counted = new Map<string, string>();
    for (const c of input.counts) counted.set(c.lineId, c.qty);
    const items = new Map((await tx.item.findMany({ where: { id: { in: t.lines.map((l) => l.itemId) } }, select: { id: true, name: true, kind: true } })).map((i) => [i.id, i]));

    // what she counted, line by line
    const recv = new Map<string, Dec>();
    for (const line of t.lines) {
      const raw = counted.get(line.id);
      const name = items.get(line.itemId)!.name;
      if (raw === undefined || !raw.trim()) throw new StockError('BAD_INPUT', `اكتب كم عدّيت من «${name}» — الصفر رقم كمان`);
      const q = assertAmount(raw, `عدّ «${name}»`);
      if (D(q).greaterThan(D(line.qtySent))) throw new StockError('NOT_ALLOWED', `عدّ «${name}» أكثر من اللي انبعت — عدّ مرة تانية، أو خلّي اللي أرسل يراجع`);
      recv.set(line.id, D(q));
    }

    // the costs: those already paid on this transfer plus the ones typed now
    const day = await todayOf(tx);
    for (const c of input.costs ?? []) await postTransferCost(tx, { transferId: t.id, number: t.number, fromWarehouseId: t.fromWarehouseId, phase: 'RECEIVE', line: c, day, userId });
    const costRows = await tx.transferCost.findMany({ where: { transferId: t.id } });
    const totalCost = sum(costRows.map((c) => D(c.amountBase).plus(D(c.commissionBase ?? '0'))));
    const arrived = t.lines.filter((l) => recv.get(l.id)!.greaterThan(ZERO));
    const costShare = new Map<string, Dec>();
    if (arrived.length > 0) split(totalCost, arrived.map((l) => recv.get(l.id)!), 6).forEach((p, i) => costShare.set(arrived[i]!.id, p));

    // her count over the lots, oldest first; the shortfall lands on the newest
    const lotIn = new Map<string, { qty: Dec; value: Dec; cost: Dec }>();
    const lineIn = new Map<string, { value: Dec; cost: Dec }>();
    for (const line of t.lines) {
      let left = recv.get(line.id)!;
      const mine = lots.filter((l) => l.lineId === line.id);
      const take = mine.map((l) => {
        const q = left.lessThan(D(l.qty)) ? left : D(l.qty);
        left = left.minus(q);
        return q;
      });
      const total = sum(take);
      const shares = total.greaterThan(ZERO) ? split(costShare.get(line.id) ?? ZERO, take, 6) : take.map(() => ZERO);
      let value: Dec = ZERO, cost: Dec = ZERO;
      mine.forEach((l, i) => {
        const q = take[i]!;
        const v = q.isZero() ? ZERO : q.greaterThanOrEqualTo(D(l.qty)) ? D(l.valueBase) : round6(D(l.valueBase).times(q).dividedBy(D(l.qty)));
        lotIn.set(l.id, { qty: q, value: v, cost: q.isZero() ? ZERO : shares[i]! });
        value = value.plus(v);
        cost = cost.plus(q.isZero() ? ZERO : shares[i]!);
      });
      lineIn.set(line.id, { value, cost });
    }

    // arrival batches: one per source batch and item (colours and sizes of one batch stay together)
    const groups = new Map<string, { itemId: string; sourceBatchId: string; fifoAt: Date; lots: typeof lots }>();
    for (const l of lots) {
      if (lotIn.get(l.id)!.qty.isZero()) continue;
      const line = t.lines.find((x) => x.id === l.lineId)!;
      const k = `${line.itemId}|${l.sourceBatchId}`;
      const g = groups.get(k) ?? { itemId: line.itemId, sourceBatchId: l.sourceBatchId, fifoAt: l.fifoAt, lots: [] };
      g.lots.push(l);
      groups.set(k, g);
    }
    const at = new Date();
    const cur = await baseCurrency(tx);
    const toBefore = new Map<string, Dec>();
    for (const line of t.lines) toBefore.set(line.id, await onHandOf(tx, t.toWarehouseId, line.itemId, line.itemVariantId));
    const ledger: { account: ReturnType<typeof accountOf>; itemId: string; batchId: string; value: ReturnType<typeof valueLine> }[] = [];
    const batchOfLot = new Map<string, string>();
    for (const g of groups.values()) {
      const item = items.get(g.itemId)!;
      const qty = sum(g.lots.map((l) => lotIn.get(l.id)!.qty));
      const value = sum(g.lots.map((l) => lotIn.get(l.id)!.value.plus(lotIn.get(l.id)!.cost)));
      const [{ n }] = await tx.$queryRaw<{ n: bigint }[]>`SELECT nextval('batch_number_seq') AS n`;
      const number = `${await getSetting(tx, 'stock.batchPrefix')}${String(n).padStart(6, '0')}`;
      const b = await tx.batch.create({
        data: { number, itemId: g.itemId, warehouseId: t.toWarehouseId, kind: 'TRANSFER_IN', status: 'OPEN', receivedAt: at, fifoAt: g.fifoAt, qtyIn: fixed(qty, 3), qtyOnHand: fixed(qty, 3), valueBase: fixed(value, 6), sourceBatchId: g.sourceBatchId, note: t.number, costPending: false, createdById: userId },
      });
      // a move per colour or size (or one for an item without them), its value split by quantity so the moves add up to the batch
      const rows = g.lots.map((l) => ({ lot: l, variantId: t.lines.find((x) => x.id === l.lineId)!.itemVariantId, qty: lotIn.get(l.id)!.qty }));
      const parts = split(value, rows.map((r) => r.qty), 6);
      for (const [i, r] of rows.entries()) {
        if (r.variantId) await tx.batchVariantQty.create({ data: { batchId: b.id, itemVariantId: r.variantId, qtyIn: fixed(r.qty, 3), qtyOnHand: fixed(r.qty, 3) } });
        await writeMove(tx, { at, warehouseId: t.toWarehouseId, itemId: g.itemId, itemVariantId: r.variantId, batchId: b.id, type: 'TRANSFER_IN', qty: r.qty, valueBase: parts[i]!, docType: 'TRANSFER', docId: t.id, key: `transfer-in:${t.id}:${r.lot.id}`, userId });
        batchOfLot.set(r.lot.id, b.id);
      }
      if (value.greaterThan(ZERO)) ledger.push({ account: accountOf(item.kind), itemId: g.itemId, batchId: b.id, value: valueLine(value) });
      await afterReceipt(tx, { op: 'RECEIPT', ops: rows.map((r) => ({ warehouseId: t.toWarehouseId, itemId: g.itemId, variantId: r.variantId, qty: r.qty })), doc: { type: 'TRANSFER', id: b.id, number: t.number }, idKey: b.id });
    }
    if (ledger.length > 0) {
      await post(tx, {
        key: `transfer-receive:${t.id}`, occurredOn: day, docType: 'TRANSFER', docId: t.id, memo: `${t.number} — استلام`, createdById: userId,
        lines: ledger.flatMap((x) => [
          { account: x.account, amount: x.value.amount, baseAmount: x.value.baseAmount, currencyCode: cur, warehouseId: t.toWarehouseId, itemId: x.itemId, batchId: x.batchId },
          { account: 'TRANSIT' as const, amount: `-${x.value.amount}`, baseAmount: `-${x.value.baseAmount}`, currencyCode: cur, transferId: t.id, itemId: x.itemId, batchId: x.batchId },
        ]),
      });
    }
    let different = false;
    for (const l of lots) await tx.transferLot.update({ where: { id: l.id }, data: { qtyReceived: fixed(lotIn.get(l.id)!.qty, 3), arrivalBatchId: batchOfLot.get(l.id) ?? null } });
    for (const line of t.lines) {
      const q = recv.get(line.id)!;
      if (q.lessThan(D(line.qtySent))) different = true;
      const li = lineIn.get(line.id)!;
      await tx.transferLine.update({
        where: { id: line.id },
        data: { qtyReceived: fixed(q, 3), unitCostInBase: q.isZero() ? null : fixed(round6(li.value.plus(li.cost).dividedBy(q)), 6), toBefore: fixed(toBefore.get(line.id)!, 3) },
      });
    }
    const status = different ? 'RECEIVED_WITH_DIFFERENCE' : 'RECEIVED';
    await tx.transfer.update({ where: { id: t.id }, data: { status, receivedAt: at, receivedById: userId } });
    await openShortfalls(tx, { id: t.id, number: t.number, toWarehouseId: t.toWarehouseId }, userId);
    await audit(tx, { userId, action: 'transfer.receive', entity: 'Transfer', entityId: t.id, after: { number: t.number, status, batches: groups.size } });
    return { id: t.id, number: t.number, status };
  });
}
