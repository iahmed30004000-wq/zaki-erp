/**
 * Exchange rates (02 §5.2). A rate is «how many units of the BASE currency one unit of this currency is worth» on one day.
 * AUTO is fetched by the daily job; MANUAL is typed by the owner and wins for its day. A posted ledger line freezes the rate it was
 * written with, so a later rate never rewrites it (the OMS rule of `exchange-rates-core.ts`, kept).
 *
 * Attribution: the rules «a typed rate wins · a currency the source must not answer for is typed only · a stale automatic rate is flagged
 * · no rate means no figure, never 1:1» are the behaviour of OMS `src/lib/exchange-rates-core.ts` (zaki-ai-OSM @ 7cc5527), re-expressed
 * in Decimal, per day, and with the lists held in settings instead of constants.
 */
import type { Prisma, PrismaClient } from '@prisma/client';
import { audit } from '../audit/log';
import { getSetting } from '../settings/settings';
import { type Dec, D, Decimal, MoneyError } from '../money/decimal';
import { roundTo } from '../money/round';

type Client = PrismaClient | Prisma.TransactionClient;

/** CARRIED: no rate was known for the day, so the last known one of the days before was carried to it («سعر قديم», decision 6 of 26/12). */
export type RateKind = 'FIXED' | 'AUTO' | 'MANUAL' | 'CARRIED';
export interface RateAnswer {
  code: string;
  day: string;
  rate: Dec;
  kind: RateKind;
  /** For a carried rate: the day it was carried from. */
  from?: string;
  /** Carried because the owner said «خلّيه ماشي لحد ما أغيّره», not because a day was missed. */
  held?: boolean;
}

const kindOf = (k: string): 'AUTO' | 'MANUAL' => (k === 'MANUAL' ? 'MANUAL' : 'AUTO');

export const normCode = (code: string) => code.trim().toUpperCase();
export const isCode = (code: string) => /^[A-Z]{3,5}$/.test(code);
export const isDay = (day: string) => /^\d{4}-\d{2}-\d{2}$/.test(day) && !Number.isNaN(Date.parse(`${day}T00:00:00Z`));
export const dayToDate = (day: string) => new Date(`${day}T00:00:00Z`);
export const dateToDay = (d: Date) => d.toISOString().slice(0, 10);

/** The calendar day it is now in the owner's zone (a setting), as «YYYY-MM-DD» with Western digits. */
export function dayIn(zone: string, now: Date): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
}

export async function todayOf(client: Client, now = new Date()): Promise<string> {
  return dayIn(await getSetting(client, 'timezone'), now);
}

export async function baseCurrency(client: Client): Promise<string> {
  return normCode(await getSetting(client, 'baseCurrency'));
}

export const parseList = (s: string): string[] =>
  [...new Set(s.split(',').map(normCode).filter(isCode))];

export async function manualOnlyCodes(client: Client): Promise<string[]> {
  return parseList(await getSetting(client, 'rates.manualOnly'));
}

/** The currencies whose typed rate stays until the next typed one. */
export async function heldCodes(client: Client): Promise<string[]> {
  return parseList(await getSetting(client, 'rates.holdTyped'));
}

/** The currencies the screens show: the base one, the listed ones, and any that already has a rate row. */
export async function knownCurrencies(client: Client): Promise<string[]> {
  const base = await baseCurrency(client);
  const listed = parseList(await getSetting(client, 'rates.currencies'));
  const rows = await client.exchangeRate.findMany({ distinct: ['currencyCode'], select: { currencyCode: true } });
  return [...new Set([base, ...listed, ...rows.map((r) => r.currencyCode)])];
}

/** The rate of one currency on one exact day: the base is 1; a typed rate beats a fetched one; none → null (never a guess). */
export async function rateFor(client: Client, day: string, rawCode: string): Promise<RateAnswer | null> {
  const code = normCode(rawCode);
  if (code === (await baseCurrency(client))) return { code, day, rate: new Decimal(1), kind: 'FIXED' };
  const rows = await client.exchangeRate.findMany({ where: { date: dayToDate(day), currencyCode: code } });
  const typed = rows.find((r) => r.kind === 'MANUAL');
  if (!typed) {
    const kept = await held(client, day, code); // before the fetched one: «لحد ما أغيّره» means the typed rate
    if (kept) return kept;
  }
  const pick = typed ?? rows.find((r) => r.kind === 'AUTO');
  if (!pick) return carried(client, day, code);
  return { code, day, rate: D(pick.rate), kind: kindOf(pick.kind) };
}

/** «خلّيه ماشي لحد ما أغيّره»: the newest typed rate before this day, with no limit of days. Never reaches forward; null when the currency is not held or nothing was typed yet. */
async function held(client: Client, day: string, code: string): Promise<RateAnswer | null> {
  if (!(await heldCodes(client)).includes(code)) return null;
  const r = await client.exchangeRate.findFirst({ where: { currencyCode: code, kind: 'MANUAL', date: { lt: dayToDate(day) } }, orderBy: { date: 'desc' } });
  return r ? { code, day, rate: D(r.rate), kind: 'CARRIED', from: dateToDay(r.date), held: true } : null;
}

/**
 * «سعر قديم» (decision 6 of 26/12): a day with no rate (a weekend, a holiday) reads the newest rate of the `rates.carryMaxDays` days before it (typed
 * before fetched on that day), marked CARRIED with the day it comes from. Nothing is written: every reader (a preview, a check, the posting itself, the
 * statements) gets the same answer for the same day, and a typed or fetched rate for the day wins as soon as it exists (lines already written keep the
 * rate they were written with). Never reaches forward. Null when the owner's switch is off or nothing is close enough. Lines that wait for a rate are
 * never rated by a carried one (`ledger/rating.ts`).
 */
async function carried(client: Client, day: string, code: string): Promise<RateAnswer | null> {
  if (!(await getSetting(client, 'rates.carryLastKnown'))) return null;
  const max = Math.max(0, Math.floor(await getSetting(client, 'rates.carryMaxDays')));
  if (max === 0) return null;
  const from = dayToDate(day);
  from.setUTCDate(from.getUTCDate() - max);
  const prev = await client.exchangeRate.findMany({ where: { currencyCode: code, kind: { in: ['MANUAL', 'AUTO'] }, date: { lt: dayToDate(day), gte: from } }, orderBy: [{ date: 'desc' }], take: 2 });
  if (prev.length === 0) return null;
  const newest = prev.filter((r) => r.date.getTime() === prev[0]!.date.getTime());
  const pick = newest.find((r) => r.kind === 'MANUAL') ?? newest[0]!;
  return { code, day, rate: D(pick.rate), kind: 'CARRIED', from: dateToDay(pick.date) };
}

export class RateInputError extends Error {}

/** The owner types the rate for a day. Replaces his own earlier typed rate for that day; the audit log keeps both. */
export async function setManualRate(
  client: Client,
  input: { day: string; code: string; rate: string; userId: string | null }
): Promise<void> {
  const code = normCode(input.code);
  if (!isCode(code)) throw new RateInputError('رمز العملة غير صحيح');
  if (!isDay(input.day)) throw new RateInputError('التاريخ غير صحيح');
  if (code === (await baseCurrency(client))) throw new RateInputError('عملة الأساس سعرها 1 دايماً');
  let rate: Dec;
  try {
    rate = D(input.rate);
  } catch (e) {
    if (e instanceof MoneyError) throw new RateInputError('اكتب السعر أرقام بس');
    throw e;
  }
  if (!rate.greaterThan(0)) throw new RateInputError('السعر لازم يكون أكبر من صفر');
  const stored = roundTo(rate, 12);
  if (!stored.greaterThan(0)) throw new RateInputError('السعر صغير كثير');
  const date = dayToDate(input.day);
  const before = await client.exchangeRate.findUnique({ where: { date_currencyCode_kind: { date, currencyCode: code, kind: 'MANUAL' } } });
  await client.exchangeRate.upsert({
    where: { date_currencyCode_kind: { date, currencyCode: code, kind: 'MANUAL' } },
    create: { date, currencyCode: code, kind: 'MANUAL', rate: stored.toString(), createdById: input.userId },
    update: { rate: stored.toString(), createdById: input.userId },
  });
  await audit(client, {
    userId: input.userId,
    action: 'rate.manual',
    entity: 'ExchangeRate',
    entityId: `${input.day}:${code}`,
    before: before ? { rate: before.rate.toString() } : undefined,
    after: { rate: stored.toString() },
  });
}

export interface RateRow {
  code: string;
  /** The rate that counts on the requested day, or null. */
  today: { rate: string; kind: RateKind; day: string; from?: string; held?: boolean } | null;
  /** The newest earlier rate, shown as «أمس» when nothing is known for the requested day. */
  earlier: { rate: string; kind: RateKind; day: string } | null;
  /** An automatic rate older than the stale limit. */
  stale: boolean;
  /** This code is never fetched; only typed. */
  manualOnly: boolean;
  /** Its typed rate stays until the next typed one. */
  hold: boolean;
}

export function daysBetween(from: string, to: string): number {
  return Math.round((dayToDate(to).getTime() - dayToDate(from).getTime()) / 86_400_000);
}

/** One row per currency for the rates screen. Money as strings. */
export async function rateRows(client: Client, day: string): Promise<RateRow[]> {
  const codes = await knownCurrencies(client);
  const base = await baseCurrency(client);
  const stale = await getSetting(client, 'rates.staleDays');
  const manualOnly = await manualOnlyCodes(client);
  const hold = await heldCodes(client);
  const rows: RateRow[] = [];
  for (const code of codes) {
    if (code === base) {
      rows.push({ code, today: { rate: '1', kind: 'FIXED', day }, earlier: null, stale: false, manualOnly: false, hold: false });
      continue;
    }
    const now = await rateFor(client, day, code);
    let earlier: RateRow['earlier'] = null;
    if (!now) {
      const prev = await client.exchangeRate.findMany({ where: { currencyCode: code, kind: { in: ['MANUAL', 'AUTO'] }, date: { lt: dayToDate(day) } }, orderBy: [{ date: 'desc' }], take: 2 });
      const p = prev.find((r) => r.kind === 'MANUAL') ?? prev[0];
      if (p) earlier = { rate: D(p.rate).toString(), kind: kindOf(p.kind), day: dateToDay(p.date) };
    }
    const shown = now ? { rate: now.rate.toString(), kind: now.kind, day, ...(now.from ? { from: now.from } : {}), ...(now.held ? { held: true } : {}) } : null;
    const isStale = !!earlier && earlier.kind === 'AUTO' && daysBetween(earlier.day, day) > stale;
    rows.push({ code, today: shown, earlier, stale: isStale, manualOnly: manualOnly.includes(code), hold: hold.includes(code) });
  }
  return rows;
}

/** The days of one currency, newest first (the «past days» behind a tap). Both kinds are listed so the owner sees what his typing replaced. */
export async function rateHistory(client: Client, rawCode: string, take = 30) {
  const rows = await client.exchangeRate.findMany({ where: { currencyCode: normCode(rawCode) }, orderBy: [{ date: 'desc' }, { kind: 'asc' }], take });
  return rows.map((r) => ({ day: dateToDay(r.date), rate: D(r.rate).toString(), kind: kindOf(r.kind) }));
}
