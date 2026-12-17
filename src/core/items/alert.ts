/** «حد التنبيه» of one item (the number at or under which it is «قرّبت تخلص»): empty removes it. One place for the two screens that edit it. */
import type { Prisma, PrismaClient } from '@prisma/client';
import { audit } from '../audit/log';
import { D } from '../money/decimal';
import { ItemError } from './items';

type Client = PrismaClient | Prisma.TransactionClient;

export class AlertLevelError extends ItemError {}

export async function setItemAlertLevel(client: Client, itemId: string, raw: string, userId: string): Promise<void> {
  const text = raw.trim();
  if (!(await client.item.findUnique({ where: { id: itemId }, select: { id: true } }))) throw new AlertLevelError('اختار الصنف');
  if (text === '') await client.itemAlert.deleteMany({ where: { itemId } });
  else {
    if (!/^\d+(\.\d{1,3})?$/.test(text)) throw new AlertLevelError('الحد رقم موجب (لحد 3 خانات بعد الفاصلة)');
    await client.itemAlert.upsert({ where: { itemId }, update: { level: D(text).toString() }, create: { itemId, level: D(text).toString() } });
  }
  await audit(client, { userId, action: 'item.alert', entity: 'ItemAlert', entityId: itemId, after: { level: text === '' ? null : text } });
}
