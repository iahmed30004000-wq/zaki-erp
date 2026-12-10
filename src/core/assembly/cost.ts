/**
 * «أضف كلفة» on an open order (02 §4.5 step 5): a line from a wallet — type from the cost list, amount in the wallet's currency, an optional commission
 * that rides with it. One entry `WIP ← WALLET` at the day's rate; the WIP of the order rises, capital does not move.
 */
import { randomUUID } from 'node:crypto';
import type { Prisma, PrismaClient } from '@prisma/client';
import { audit } from '../audit/log';
import { type LineInput, post } from '../ledger/post';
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
