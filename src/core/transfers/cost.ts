/**
 * «أضف كلفة» on a transfer: on a draft it is kept to be paid at sending; on one that is on the road it is paid now from its wallet
 * (`TRANSIT ← WALLET`, commission riding with it) and lands on the units when they arrive. After the receiving a cost belongs to the arrived
 * batch («أضف كلفة» of the batch).
 */
import type { Prisma, PrismaClient } from '@prisma/client';
import { audit } from '../audit/log';
import { type CostLineInput, checkLine } from '../stock/cost-lines';
import { StockError } from '../stock/errors';
import { todayOf } from '../rates/rates';
import { inTx } from '../tx';
import { lockTransfer, postTransferCost } from './common';

type Client = PrismaClient | Prisma.TransactionClient;

export function addTransferCost(client: Client, input: { transferId: string; line: CostLineInput }, userId: string) {
  return inTx(client, async (tx) => {
    const t = await lockTransfer(tx, input.transferId);
    if (t.status === 'DRAFT') {
      await checkLine(tx, input.line);
      const draft = (Array.isArray(t.draftCosts) ? t.draftCosts : []) as unknown as CostLineInput[];
      await tx.transfer.update({ where: { id: t.id }, data: { draftCosts: [...draft, input.line] as unknown as Prisma.InputJsonValue } });
      return { paid: false };
    }
    if (t.status !== 'SENT') throw new StockError('NOT_ALLOWED', 'الكلفة بتنضاف والنقل بالطريق — بعد الوصول أضفها على الدفعة اللي وصلت');
    await postTransferCost(tx, { transferId: t.id, number: t.number, fromWarehouseId: t.fromWarehouseId, phase: 'ROAD', line: input.line, day: await todayOf(tx), userId });
    await audit(tx, { userId, action: 'transfer.cost', entity: 'Transfer', entityId: t.id, after: { number: t.number } });
    return { paid: true };
  });
}
