/** Typing on an open sheet: figures (zero is a figure), and an item found that the books did not list. The people who typed are remembered: none of them may approve. */
import type { Prisma, PrismaClient } from '@prisma/client';
import { audit } from '../audit/log';
import { D, fixed } from '../money/decimal';
import { StockError } from '../stock/errors';
import { inTx } from '../tx';
import { assertAmount } from '../wallets/dates';
import { need } from './common';
import { lineTargets } from './open';

type Client = PrismaClient | Prisma.TransactionClient;

async function lockOpen(tx: Prisma.TransactionClient, sheetId: string) {
  await tx.$executeRaw`SELECT id FROM count_sheet WHERE id = ${sheetId} FOR UPDATE`;
  const sheet = await tx.countSheet.findUnique({ where: { id: sheetId } });
  if (!sheet) throw new StockError('NOT_FOUND', 'ورقة الجرد مو موجودة');
  if (sheet.status !== 'OPEN') throw new StockError('NOT_ALLOWED', 'ورقة الجرد انقدّمت — ما بتتعدّل');
  return sheet;
}

const remember = (tx: Prisma.TransactionClient, sheet: { id: string; writerIds: string[] }, userId: string) =>
  sheet.writerIds.includes(userId) ? Promise.resolve() : tx.countSheet.update({ where: { id: sheet.id }, data: { writerIds: [...sheet.writerIds, userId] } });

/** Saves the figures typed so far. A blank clears the line (not counted yet). */
export function writeCounts(client: Client, input: { sheetId: string; entries: { lineId: string; counted: string }[] }, userId: string) {
  return inTx(client, async (tx) => {
    const sheet = await lockOpen(tx, input.sheetId);
    let saved = 0;
    for (const e of input.entries) {
      const line = await tx.countLine.findUnique({ where: { id: e.lineId } });
      need(line && line.sheetId === sheet.id, 'بند مو موجود بالورقة', 'NOT_FOUND');
      const t = e.counted.trim();
      const counted = t === '' ? null : fixed(D(assertAmount(t, 'العدد')), 3);
      await tx.countLine.update({ where: { id: line!.id }, data: { counted, writtenById: userId } });
      saved += 1;
    }
    if (saved > 0) await remember(tx, sheet, userId);
    return { saved };
  });
}

/** «صنف لقيته»: an item the sheet did not list (or, on an opening sheet, the items that are there). One line per colour/size. */
export function addCountItem(client: Client, input: { sheetId: string; itemId: string }, userId: string) {
  return inTx(client, async (tx) => {
    const sheet = await lockOpen(tx, input.sheetId);
    const targets = await lineTargets(tx, input.itemId);
    const have = await tx.countLine.findMany({ where: { sheetId: sheet.id, itemId: input.itemId } });
    let added = 0;
    for (const t of targets) {
      if (have.some((l) => l.itemVariantId === t.itemVariantId)) continue;
      await tx.countLine.create({ data: { sheetId: sheet.id, itemId: t.itemId, itemVariantId: t.itemVariantId } });
      added += 1;
    }
    need(added > 0, 'هالصنف موجود بالورقة');
    await remember(tx, sheet, userId);
    await audit(tx, { userId, action: 'count.add_item', entity: 'CountSheet', entityId: sheet.id, after: { itemId: input.itemId, lines: added } });
    return { added };
  });
}
