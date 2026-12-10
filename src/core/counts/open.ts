/**
 * «ورقة جرد جديدة»: one warehouse, one mode. A regular sheet lists what the books say is in the warehouse (the counter never sees how many); an opening sheet starts
 * empty and takes the items the keeper adds. One open sheet per warehouse and mode at a time.
 */
import type { Prisma, PrismaClient } from '@prisma/client';
import { audit } from '../audit/log';
import { isDay } from '../rates/rates';
import { getSetting } from '../settings/settings';
import { StockError } from '../stock/errors';
import { inTx } from '../tx';
import { need, nextSheetNumber } from './common';

type Client = PrismaClient | Prisma.TransactionClient;

export interface OpenInput {
  warehouseId: string;
  mode: 'REGULAR' | 'OPENING';
  /** OPENING: the day the opening batches take as their age (default today). */
  ageDay?: string;
}

/** The lines an item takes on a sheet: itself, or one per active colour/size. */
export async function lineTargets(client: Client, itemId: string): Promise<{ itemId: string; itemVariantId: string | null }[]> {
  const item = await client.item.findUnique({ where: { id: itemId }, include: { variants: { where: { isActive: true }, orderBy: { label: 'asc' } } } });
  need(item && item.isActive, 'الصنف مو موجود أو موقوف', 'NOT_FOUND');
  if (!item!.hasVariants) return [{ itemId, itemVariantId: null }];
  need(item!.variants.length > 0, `«${item!.name}» ما إله ألوان أو مقاسات بعد`);
  return item!.variants.map((v) => ({ itemId, itemVariantId: v.id }));
}

export function openSheet(client: Client, input: OpenInput, userId: string) {
  return inTx(client, async (tx) => {
    const wh = await tx.warehouse.findUnique({ where: { id: input.warehouseId } });
    if (!wh || !wh.isActive) throw new StockError('BAD_INPUT', 'اختار المخزن');
    need(input.mode === 'REGULAR' || input.mode === 'OPENING', 'اختار نوع الجرد');
    const ageDay = input.mode === 'OPENING' ? (input.ageDay?.trim() || null) : null;
    if (ageDay) need(isDay(ageDay), 'تاريخ عمر البضاعة مو مفهوم');
    const busy = await tx.countSheet.findFirst({ where: { warehouseId: wh.id, mode: input.mode, status: { in: ['OPEN', 'SUBMITTED'] } } });
    if (busy) throw new StockError('NOT_ALLOWED', `في ورقة جرد ${busy.status === 'OPEN' ? 'مفتوحة' : 'مقدَّمة'} لهالمخزن (${busy.number}) — خلّصها أول`);
    const sheet = await tx.countSheet.create({ data: { number: await nextSheetNumber(tx, await getSetting(tx, 'counts.numberPrefix')), warehouseId: wh.id, mode: input.mode, openedById: userId, ageDay } });
    let lines = 0;
    if (input.mode === 'REGULAR') {
      const batches = await tx.batch.findMany({ where: { warehouseId: wh.id, qtyOnHand: { gt: 0 } }, select: { itemId: true } });
      const items = [...new Set(batches.map((b) => b.itemId))];
      const found = await tx.item.findMany({ where: { id: { in: items }, isActive: true }, orderBy: { name: 'asc' }, select: { id: true } });
      for (const it of found) {
        for (const t of await lineTargets(tx, it.id)) {
          await tx.countLine.create({ data: { sheetId: sheet.id, itemId: t.itemId, itemVariantId: t.itemVariantId } });
          lines += 1;
        }
      }
    }
    await audit(tx, { userId, action: 'count.open', entity: 'CountSheet', entityId: sheet.id, after: { number: sheet.number, warehouseId: wh.id, mode: input.mode, lines } });
    return { id: sheet.id, number: sheet.number, lines };
  });
}
