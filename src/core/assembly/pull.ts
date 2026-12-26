/**
 * «اسحب» (02 §4.5 step 4): FIFO lots of each ticked component leave the warehouse into the order, one `AssemblyPull` row per lot, all of one press under one
 * `pullNo`; one entry `WIP ← STOCK_MATERIALS`. A quantity above what is there is refused with «المتاح {x} بس», and nothing of that press is written.
 * «رجّع» takes a whole pull, or one material of it, back into the SAME lots at the value they left with.
 */
import type { Prisma, PrismaClient } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { audit } from '../audit/log';
import { post } from '../ledger/post';
import { baseCurrency, todayOf } from '../rates/rates';
import { D, ZERO, fixed, sum } from '../money/decimal';
import { gateIssue, withCounter } from '../links/push/stock-ops';
import { afterReceipt } from '../stock/mirror/after';
import { StockError } from '../stock/errors';
import { issueFifo } from '../stock/issue';
import { writeMove } from '../stock/moves';
import { inTx } from '../tx';
import { assertAmount } from '../wallets/dates';
import { heldInOrder, inOrder } from '../damage/order-component';
import { lockOrder, mustBeOpen, valueLine } from './common';
import { type OpenInput, openOrder } from './open';

type Client = PrismaClient | Prisma.TransactionClient;
export interface PullLine { materialItemId: string; qty: string }

/** What is available of a material in a warehouse: the sum of what its lots hold. */
async function available(tx: Prisma.TransactionClient, warehouseId: string, itemId: string) {
  const a = await tx.batch.aggregate({ where: { warehouseId, itemId, qtyOnHand: { gt: 0 } }, _sum: { qtyOnHand: true } });
  return D(a._sum.qtyOnHand ?? '0');
}

const fig = (v: string) => v.replace(/(\.\d*?)0+$/, '$1').replace(/\.$/, '');

/** One press of «اسحب». With `open`, the order is created by this press (nothing is saved before it). */
export function pullMaterials(client: Client, input: { orderId?: string | null; open?: OpenInput; lines: PullLine[] }, userId: string) {
  return withCounter(client, { call: 'assembly.pull', args: { input, userId }, docType: 'ASSEMBLY', docId: input.orderId ?? `new:${randomUUID()}` }, () => pullIn(client, input, userId));
}

function pullIn(client: Client, input: { orderId?: string | null; open?: OpenInput; lines: PullLine[] }, userId: string) {
  return inTx(client, async (tx) => {
    const order = input.orderId ? await lockOrder(tx, input.orderId) : input.open ? await openOrder(tx, input.open, userId) : null;
    if (!order) throw new StockError('BAD_INPUT', 'ما في أمر تجميع');
    mustBeOpen(order);
    if (input.lines.length === 0) throw new StockError('BAD_INPUT', 'علّم مكوّن واكتب كميته');
    const seen = new Set<string>();
    const lines = input.lines.map((l) => {
      if (seen.has(l.materialItemId)) throw new StockError('BAD_INPUT', 'المكوّن انكتب مرتين');
      seen.add(l.materialItemId);
      return { materialItemId: l.materialItemId, qty: assertAmount(l.qty, 'الكمية', { positive: true }) };
    });
    const top = await tx.assemblyPull.aggregate({ where: { assemblyOrderId: order.id }, _max: { pullNo: true } });
    const pullNo = (top._max.pullNo ?? 0) + 1;
    const cur = await baseCurrency(tx);
    const day = await todayOf(tx);
    const ledger: { account: 'WIP' | 'STOCK_MATERIALS'; amount: string; baseAmount: string; itemId: string; batchId: string }[] = [];
    for (const l of lines) {
      const m = await tx.item.findUnique({ where: { id: l.materialItemId } });
      if (!m || m.kind !== 'MATERIAL' || !m.isActive) throw new StockError('BAD_INPUT', 'في مكوّن مو موجود أو موقوف');
      if (m.hasVariants) throw new StockError('NOT_ALLOWED', `${m.name}: المكوّنات بألوان ومقاسات لسا مو مدعومة بالتجميع`);
      const have = await available(tx, order.warehouseId, m.id);
      if (D(l.qty).greaterThan(have)) throw new StockError('NOT_ENOUGH', `${m.name}: المتاح ${fig(fixed(have, 3))} بس`);
      const out = await issueFifo(tx, { warehouseId: order.warehouseId, itemId: m.id, qty: l.qty, type: 'PULL', docType: 'ASSEMBLY', docId: order.id, key: `assembly-pull:${order.id}:${pullNo}:${m.id}`, userId });
      for (const p of out.pieces) {
        await tx.assemblyPull.create({ data: { assemblyOrderId: order.id, pullNo, materialItemId: m.id, batchId: p.batchId, qty: fixed(p.qty, 3), valueBase: fixed(p.valueBase, 6), unpriced: p.unpriced, createdById: userId } });
        if (p.valueBase.greaterThan(ZERO)) {
          const v = valueLine(p.valueBase);
          ledger.push({ account: 'WIP', ...v, itemId: m.id, batchId: p.batchId }, { account: 'STOCK_MATERIALS', amount: `-${v.amount}`, baseAmount: `-${v.baseAmount}`, itemId: m.id, batchId: p.batchId });
        }
      }
    }
    if (ledger.length > 0) {
      await post(tx, {
        key: `assembly-pull:${order.id}:${pullNo}`, occurredOn: day, docType: 'ASSEMBLY', docId: order.id, memo: `${order.number} — سحب ${pullNo}`, createdById: userId,
        lines: ledger.map((x) => ({ account: x.account, amount: x.amount, baseAmount: x.baseAmount, currencyCode: cur, warehouseId: order.warehouseId, itemId: x.itemId, batchId: x.batchId, assemblyOrderId: x.account === 'WIP' ? order.id : undefined })),
      });
    }
    await gateIssue(tx, { ops: lines.map((l) => ({ warehouseId: order.warehouseId, itemId: l.materialItemId, variantId: null, qty: D(l.qty) })), doc: { type: 'ASSEMBLY', id: order.id, number: order.number } });
    await audit(tx, { userId, action: 'assembly.pull', entity: 'AssemblyOrder', entityId: order.id, after: { pullNo, lines: lines.length } });
    return { orderId: order.id, number: order.number, pullNo };
  });
}

/** «رجّع»: the whole pull, or one material of it. The same lots get the same quantity back at the value they left with. */
export function returnPull(client: Client, input: { orderId: string; pullNo: number; materialItemId?: string | null }, userId: string) {
  return inTx(client, async (tx) => {
    const order = await lockOrder(tx, input.orderId);
    mustBeOpen(order);
    const rows = await tx.assemblyPull.findMany({ where: { assemblyOrderId: order.id, pullNo: input.pullNo, ...(input.materialItemId ? { materialItemId: input.materialItemId } : {}) }, include: { reprice: true } });
    const done = new Set((await tx.assemblyPull.findMany({ where: { assemblyOrderId: order.id, reversalOfId: { not: null } }, select: { reversalOfId: true } })).map((r) => r.reversalOfId));
    const live = rows.filter((r) => !r.reversalOfId && !done.has(r.id));
    if (live.length === 0) throw new StockError('NOT_ALLOWED', 'ما في شي ينرجّع هون — انرجّع من قبل');
    // units reported broken and waiting for the second hand never go back to a lot as sound stock
    for (const mid of new Set(live.map((r) => r.materialItemId))) {
      const back = sum(live.filter((r) => r.materialItemId === mid).map((r) => D(r.qty)));
      if ((await inOrder(tx, order.id, mid)).minus(back).lessThan(await heldInOrder(tx, order.id, mid))) throw new StockError('NOT_ALLOWED', 'في قطع من هالمكوّن بانتظار اعتماد إتلاف — احسم الإتلاف أول');
    }
    const cur = await baseCurrency(tx);
    const day = await todayOf(tx);
    const ledger: { account: 'WIP' | 'STOCK_MATERIALS'; amount: string; baseAmount: string; itemId: string; batchId: string }[] = [];
    for (const r of live) {
      const reprice = sum(r.reprice.map((x) => D(x.valueBase)));
      const value = D(r.valueBase).plus(reprice);
      await tx.$executeRaw`SELECT id FROM batch WHERE id = ${r.batchId} FOR UPDATE`;
      const b = await tx.batch.findUniqueOrThrow({ where: { id: r.batchId } });
      await tx.batch.update({ where: { id: b.id }, data: { qtyOnHand: fixed(D(b.qtyOnHand).plus(D(r.qty)), 3), valueBase: fixed(D(b.valueBase).plus(value), 6), status: b.status === 'CLOSED' ? 'OPEN' : b.status } });
      await tx.assemblyPull.create({ data: { assemblyOrderId: order.id, pullNo: r.pullNo, materialItemId: r.materialItemId, batchId: r.batchId, qty: fixed(D(r.qty).negated(), 3), valueBase: fixed(value.negated(), 6), unpriced: r.unpriced, reversalOfId: r.id, createdById: userId } });
      await writeMove(tx, { at: new Date(), warehouseId: order.warehouseId, itemId: r.materialItemId, batchId: r.batchId, type: 'RETURN_TO_BATCH', qty: D(r.qty), valueBase: value, docType: 'ASSEMBLY', docId: order.id, key: `assembly-return:${r.id}`, userId });
      if (value.greaterThan(ZERO)) {
        const v = valueLine(value);
        ledger.push({ account: 'STOCK_MATERIALS', ...v, itemId: r.materialItemId, batchId: r.batchId }, { account: 'WIP', amount: `-${v.amount}`, baseAmount: `-${v.baseAmount}`, itemId: r.materialItemId, batchId: r.batchId });
      }
    }
    if (ledger.length > 0) {
      await post(tx, {
        key: `assembly-return:${order.id}:${live[0]!.id}`, occurredOn: day, docType: 'ASSEMBLY', docId: order.id, memo: `${order.number} — رجّع من سحب ${input.pullNo}`, createdById: userId,
        lines: ledger.map((x) => ({ account: x.account, amount: x.amount, baseAmount: x.baseAmount, currencyCode: cur, warehouseId: order.warehouseId, itemId: x.itemId, batchId: x.batchId, assemblyOrderId: x.account === 'WIP' ? order.id : undefined })),
      });
    }
    await afterReceipt(tx, { op: 'RECEIPT', ops: live.map((r) => ({ warehouseId: order.warehouseId, itemId: r.materialItemId, variantId: null, qty: D(r.qty) })), doc: { type: 'ASSEMBLY', id: order.id, number: order.number }, idKey: `return:${live[0]!.id}` });
    await audit(tx, { userId, action: 'assembly.return', entity: 'AssemblyOrder', entityId: order.id, after: { pullNo: input.pullNo, material: input.materialItemId ?? null, rows: live.length } });
    return { returned: live.length };
  });
}
