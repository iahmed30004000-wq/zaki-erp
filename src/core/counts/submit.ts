/**
 * «قدّم الجرد»: every line has a figure (a zero is a figure). The books' figure is read now and frozen on the line; from here the counted figures do not change,
 * and the one who counts never sees what was expected.
 */
import type { Prisma, PrismaClient } from '@prisma/client';
import { audit } from '../audit/log';
import { D, ZERO, fixed, sum } from '../money/decimal';
import { StockError } from '../stock/errors';
import { inTx } from '../tx';
import { need } from './common';

type Client = PrismaClient | Prisma.TransactionClient;

export function submitSheet(client: Client, sheetId: string, userId: string) {
  return inTx(client, async (tx) => {
    await tx.$executeRaw`SELECT id FROM count_sheet WHERE id = ${sheetId} FOR UPDATE`;
    const sheet = await tx.countSheet.findUnique({ where: { id: sheetId }, include: { lines: true } });
    if (!sheet) throw new StockError('NOT_FOUND', 'ورقة الجرد مو موجودة');
    if (sheet.status !== 'OPEN') throw new StockError('NOT_ALLOWED', 'ورقة الجرد انقدّمت من قبل');
    need(sheet.lines.length > 0, 'الورقة فاضية — ضيف أصناف');
    const missing = sheet.lines.filter((l) => l.counted === null);
    if (missing.length > 0) throw new StockError('BAD_INPUT', `لسا ${missing.length} بند بدون عدد — اكتب الرقم، والصفر رقم كمان`);
    if (sheet.mode === 'REGULAR') {
      const batches = await tx.batch.findMany({ where: { warehouseId: sheet.warehouseId, qtyOnHand: { gt: 0 } }, include: { variants: true } });
      for (const l of sheet.lines) {
        const mine = batches.filter((b) => b.itemId === l.itemId);
        const expected = l.itemVariantId ? sum(mine.flatMap((b) => b.variants.filter((v) => v.itemVariantId === l.itemVariantId).map((v) => D(v.qtyOnHand)))) : sum(mine.map((b) => D(b.qtyOnHand)));
        await tx.countLine.update({ where: { id: l.id }, data: { expected: fixed(expected, 3) } });
      }
    } else {
      for (const l of sheet.lines) await tx.countLine.update({ where: { id: l.id }, data: { expected: fixed(ZERO, 3) } });
    }
    await tx.countSheet.update({ where: { id: sheet.id }, data: { status: 'SUBMITTED', submittedById: userId, submittedAt: new Date() } });
    await audit(tx, { userId, action: 'count.submit', entity: 'CountSheet', entityId: sheet.id, after: { number: sheet.number, lines: sheet.lines.length } });
    return { id: sheet.id, number: sheet.number };
  });
}
