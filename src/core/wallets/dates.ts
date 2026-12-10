import type { Prisma, PrismaClient } from '@prisma/client';
import { isDay, todayOf } from '../rates/rates';
import { getSetting } from '../settings/settings';
import { WalletError } from './errors';

type Client = PrismaClient | Prisma.TransactionClient;

/**
 * The REAL day of a movement (ported rule: OMS `real-date.ts`, zaki-ai-osm @ 7cc5527): the day the money really moved, typed by the person.
 * Not before the earliest day the owner set (a typing slip, a year of 0202), and not after today in the owner's zone (a movement is
 * written after it happens, not before). The registration moment is kept apart by the ledger itself (`postedAt`).
 */
export async function assertRealDay(client: Client, day: string, now = new Date()): Promise<string> {
  const d = day.trim();
  if (!isDay(d)) throw new WalletError('BAD_INPUT', 'التاريخ مش مفهوم — اختار يوم من الخانة');
  if (d > (await todayOf(client, now))) throw new WalletError('BAD_INPUT', 'تاريخ الحركة بالمستقبل — الحركة بتنسجّل بعد ما تصير، مش قبل');
  if (d < (await getSetting(client, 'wallets.earliestDay'))) throw new WalletError('BAD_INPUT', 'تاريخ الحركة قديم كتير — راجع السنة');
  return d;
}

/** A money figure as typed: a plain decimal of at most three places, above zero when `positive`. */
export function assertAmount(text: string, what: string, opts: { positive?: boolean } = {}): string {
  const t = text.trim().replace(/[\u0660-\u0669]/g, (c) => String(c.charCodeAt(0) - 0x0660)).replace(/,/g, '');
  if (!/^\d+(\.\d{1,3})?$/.test(t)) throw new WalletError('BAD_INPUT', `${what}: اكتب رقم بحد أقصى ثلاث منازل بعد الفاصلة`);
  if (opts.positive && /^0+(\.0+)?$/.test(t)) throw new WalletError('BAD_INPUT', `${what} لازم يكون أكبر من صفر`);
  return t;
}

/** The instant a wall-clock moment («2026-12-10» «14:30») is in the owner's zone (a setting), as a Date. */
export function momentInZone(zone: string, day: string, time: string): Date {
  const guess = new Date(`${day}T${time}:00Z`);
  const f = new Intl.DateTimeFormat('en-CA', { timeZone: zone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' });
  const p = Object.fromEntries(f.formatToParts(guess).map((x) => [x.type, Number.parseInt(x.value, 10)]));
  const asUtc = Date.UTC(p.year!, p.month! - 1, p.day!, p.hour!, p.minute!, p.second!);
  return new Date(guess.getTime() - (asUtc - guess.getTime()));
}
