/** «ارفض» (or the person who asked withdrawing their own): the order ends, its hold is released by the status alone — no unit and no value ever moved. */
import type { Prisma, PrismaClient } from '@prisma/client';
import { audit } from '../audit/log';
import { StockError } from '../stock/errors';
import { inTx } from '../tx';

type Client = PrismaClient | Prisma.TransactionClient;

export function rejectDamage(client: Client, input: { orderId: string; note?: string; canDecide: boolean }, userId: string) {
  return inTx(client, async (tx) => {
    await tx.$executeRaw`SELECT id FROM damage_order WHERE id = ${input.orderId} FOR UPDATE`;
    const o = await tx.damageOrder.findUnique({ where: { id: input.orderId } });
    if (!o) throw new StockError('NOT_FOUND', 'طلب الإتلاف مو موجود');
    if (!input.canDecide && o.requestedById !== userId) throw new StockError('NOT_ALLOWED', 'بتقدر تسحب طلبك إنت بس');
    if (o.status !== 'PENDING') throw new StockError('NOT_ALLOWED', 'هالطلب انحسم من قبل');
    await tx.damageOrder.update({ where: { id: o.id }, data: { status: 'REJECTED', decidedById: userId, decidedAt: new Date(), decisionNote: input.note?.trim() || null } });
    await audit(tx, { userId, action: 'damage.reject', entity: 'DamageOrder', entityId: o.id, after: { number: o.number } });
    return { id: o.id, number: o.number };
  });
}
