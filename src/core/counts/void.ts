/** «ألغِ الورقة»: an open or submitted sheet ends with a reason. Nothing was ever posted by it, so nothing is reversed. */
import type { Prisma, PrismaClient } from '@prisma/client';
import { audit } from '../audit/log';
import { StockError } from '../stock/errors';
import { inTx } from '../tx';
import { need } from './common';

type Client = PrismaClient | Prisma.TransactionClient;

export function voidSheet(client: Client, input: { sheetId: string; reason: string; canDecide: boolean }, userId: string) {
  return inTx(client, async (tx) => {
    await tx.$executeRaw`SELECT id FROM count_sheet WHERE id = ${input.sheetId} FOR UPDATE`;
    const sheet = await tx.countSheet.findUnique({ where: { id: input.sheetId } });
    if (!sheet) throw new StockError('NOT_FOUND', 'ورقة الجرد مو موجودة');
    if (!input.canDecide && sheet.openedById !== userId) throw new StockError('NOT_ALLOWED', 'بتلغي ورقتك إنت بس');
    if (sheet.status !== 'OPEN' && sheet.status !== 'SUBMITTED') throw new StockError('NOT_ALLOWED', 'هالورقة انحسمت من قبل');
    const reason = input.reason.trim().replace(/\s+/g, ' ');
    need(reason, 'اكتب ليش بدك تلغيها');
    await tx.countSheet.update({ where: { id: sheet.id }, data: { status: 'VOIDED', decidedById: userId, decidedAt: new Date(), decisionNote: reason } });
    await audit(tx, { userId, action: 'count.void', entity: 'CountSheet', entityId: sheet.id, after: { number: sheet.number, reason } });
    return { id: sheet.id, number: sheet.number };
  });
}
