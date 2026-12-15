/**
 * A typed rate far from the last known one is probably a slip of the finger (×10): once saved it rates every waiting movement of that day for good (Fix 1e). So the screen asks first.
 * Pure reading — nothing is written here. The distance (a percent) is the owner's setting `rates.confirmJumpPercent`; 0 turns the question off.
 */
import type { Prisma, PrismaClient } from '@prisma/client';
import { D } from '../money/decimal';
import { getSetting } from '../settings/settings';
import { dayToDate, isCode, isDay, normCode } from './rates';

type Client = PrismaClient | Prisma.TransactionClient;

export interface RateJump {
  needsConfirm: boolean;
  /** What to say to the person; empty when there is nothing to ask. */
  sentence: string;
}

export async function checkRateJump(client: Client, input: { code: string; day: string; rate: string }): Promise<RateJump> {
  const none: RateJump = { needsConfirm: false, sentence: '' };
  const code = normCode(input.code);
  if (!isCode(code) || !isDay(input.day)) return none;
  let rate;
  try {
    rate = D(input.rate);
  } catch {
    return none;
  }
  if (!rate.greaterThan(0)) return none;
  const limit = D(String(await getSetting(client, 'rates.confirmJumpPercent')));
  if (!limit.greaterThan(0)) return none;
  // the last rate known before or on that day, typed first and then fetched; the day's own typed rate (the one being replaced) does not count as «last»
  const rows = await client.exchangeRate.findMany({ where: { currencyCode: code, date: { lte: dayToDate(input.day) } }, orderBy: [{ date: 'desc' }], take: 6 });
  const last = rows.find((r) => !(r.kind === 'MANUAL' && r.date.getTime() === dayToDate(input.day).getTime())) ?? null;
  if (!last) return none;
  const before = D(last.rate);
  const percent = rate.minus(before).abs().dividedBy(before).times(100);
  if (!percent.greaterThan(limit)) return none;
  const waiting = await client.journalLine.count({ where: { currencyCode: code, amountBase: null, entry: { occurredOn: dayToDate(input.day) } } });
  const shown = percent.toDecimalPlaces(0).toString();
  return {
    needsConfirm: true,
    sentence: `السعر الجديد ${rate.toString()} بيبعد ${shown}% عن آخر سعر معروف (${before.toString()})${waiting > 0 ? `، وبيسعّر ${waiting} حركة منتظرة لهاليوم لآخر مرة` : ''}. إذا الرقم صح اضغط «أكّد وسجّل»، وإلا صلّحه.`,
  };
}
