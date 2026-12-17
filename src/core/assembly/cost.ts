/**
 * «أضف كلفة» on an open order (02 §4.5 step 5): a line from a wallet — type from the cost list, amount in the wallet's currency, an optional commission
 * that rides with it. One entry `WIP ← WALLET` at the day's rate; the WIP of the order rises, capital does not move.
 */
import { randomUUID } from 'node:crypto';
import type { Prisma, PrismaClient } from '@prisma/client';
import { audit } from '../audit/log';
import { type LineInput, post } from '../ledger/post';
import { reverse } from '../ledger/reverse';
import { todayOf } from '../rates/rates';
import { StockError } from '../stock/errors';
import { D, ZERO } from '../money/decimal';
import { type CostLineInput, checkLine } from '../stock/cost-lines';
import { inTx } from '../tx';
import { assertRealDay } from '../wallets/dates';
import { lockOrder, mustBeOpen } from './common';
import { type OpenInput, openOrder } from './open';

type Client = PrismaClient | Prisma.TransactionClient;

export function addAssemblyCost(client: Client, input: { orderId?: string | null; open?: OpenInput; line: CostLineInput; day: string }, userId: string) {
  return inTx(client, async (tx) => {
    const order = input.orderId ? await lockOrder(tx, input.orderId) : input.open ? await openOrder(tx, input.open, userId) : null;
    if (!order) throw new Error('no order');
    mustBeOpen(order);
    const c = await checkLine(tx, input.line);
    const day = await assertRealDay(tx, input.day);
    const id = randomUUID();
    const dims = { warehouseId: order.warehouseId, assemblyOrderId: order.id };
    const cur = c.wallet.currencyCode;
    const lines: LineInput[] = [
      { account: 'WIP', amount: c.amount, currencyCode: cur, ...dims },
      { account: 'WALLET', amount: `-${c.amount}`, currencyCode: cur, walletId: c.wallet.id, ...dims },
    ];
    const hasCommission = !D(c.commission).isZero();
    if (hasCommission) {
      lines.push(
        { account: 'WIP', amount: c.commission, currencyCode: cur, isCommission: true, ...dims },
        { account: 'WALLET', amount: `-${c.commission}`, currencyCode: cur, walletId: c.wallet.id, isCommission: true, ...dims }
      );
    }
    const { entry } = await post(tx, { key: `assembly-cost:${id}`, occurredOn: day, docType: 'ASSEMBLY', docId: order.id, memo: `${order.number} — ${c.type.name}`, createdById: userId, lines });
    const main = entry.lines.find((l) => l.account === 'WIP' && !l.isCommission)!;
    const comm = entry.lines.find((l) => l.account === 'WIP' && l.isCommission);
    await tx.assemblyCost.create({
      data: {
        id, assemblyOrderId: order.id, costTypeId: c.type.id, amount: c.amount, currencyCode: cur, rate: D(main.rate).toString(), amountBase: D(main.amountBase).toString(), walletId: c.wallet.id,
        commissionAmount: hasCommission ? c.commission : null, commissionBase: comm ? D(comm.amountBase).toString() : null, journalEntryId: entry.id, createdById: userId,
      },
    });
    await audit(tx, { userId, action: 'assembly.cost', entity: 'AssemblyOrder', entityId: order.id, after: { costId: id, day } });
    return { orderId: order.id, number: order.number, costId: id, added: D(main.amountBase).plus(comm ? D(comm.amountBase) : ZERO).toString() };
  });
}

/**
 * «ألغِ الكلفة» on an OPEN order (OPEN-MAP 8): a cost added by mistake is taken back by a REVERSING entry (the original stays, the money returns to the same wallet at the original rate)
 * and a mirror row with negative figures, so the order's WIP falls by exactly what the cost added. Nothing is edited or deleted; a reversal itself cannot be reversed, and a cost is reversed once.
 * A finished order is closed: its cost went into the batch.
 */
export function reverseAssemblyCost(client: Client, input: { costId: string; reason: string; orderId?: string }, userId: string) {
  return inTx(client, async (tx) => {
    const reason = input.reason.trim().replace(/\s+/g, ' ');
    if (!reason) throw new StockError('BAD_INPUT', 'اكتب ليش بدك تلغي الكلفة');
    if (reason.length > 300) throw new StockError('BAD_INPUT', 'السبب أطول من 300 حرف');
    const cost = await tx.assemblyCost.findUnique({ where: { id: input.costId } });
    if (!cost || (input.orderId && cost.assemblyOrderId !== input.orderId)) throw new StockError('NOT_FOUND', 'الكلفة مو موجودة');
    if (!cost.journalEntryId) throw new StockError('NOT_ALLOWED', 'هالكلفة بلا قيد — ما بتنعكس');
    const order = await lockOrder(tx, cost.assemblyOrderId);
    mustBeOpen(order);
    if (D(cost.amount).isNegative()) throw new StockError('NOT_ALLOWED', 'هاي كلفة معكوسة أصلاً — ما بتنعكس');
    if (await tx.journalEntry.findUnique({ where: { reversalOfId: cost.journalEntryId }, select: { id: true } })) throw new StockError('NOT_ALLOWED', 'هالكلفة انلغت من قبل');
    const { entry } = await reverse(tx, cost.journalEntryId, `إلغاء كلفة ${order.number}: ${reason}`, { userId, occurredOn: await todayOf(tx) });
    await tx.assemblyCost.create({
      data: {
        assemblyOrderId: order.id, costTypeId: cost.costTypeId, amount: D(cost.amount).negated().toString(), currencyCode: cost.currencyCode, rate: cost.rate, amountBase: D(cost.amountBase).negated().toString(), walletId: cost.walletId,
        commissionAmount: cost.commissionAmount === null ? null : D(cost.commissionAmount).negated().toString(), commissionBase: cost.commissionBase === null ? null : D(cost.commissionBase).negated().toString(), journalEntryId: entry.id, createdById: userId,
      },
    });
    await audit(tx, { userId, action: 'assembly.cost_reverse', entity: 'AssemblyOrder', entityId: order.id, after: { costId: cost.id, reason } });
    return { orderId: order.id, number: order.number, reversed: D(cost.amountBase).plus(D(cost.commissionBase ?? '0')).toString() };
  });
}
