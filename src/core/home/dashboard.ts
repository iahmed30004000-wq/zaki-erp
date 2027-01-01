/**
 * THE HOME AS A DASHBOARD (owner, 1/1): the sales, the expenses and the real profit of a range beside the same length of time before it,
 * the sales day by day, and the expenses by type. Everything is read from the ledger lines, by the same rule as «الأرباح»
 * (`profit/real.ts`): the entries that touch the owners' equity are left out, and the real profit of a day is minus its result lines —
 * so the days add up to the figure of the profit screen to the last digit.
 * The figures leave here as strings; only the places on the drawing (0…1000) are whole numbers.
 */
import { Prisma, type PrismaClient } from '@prisma/client';
import { unratedOf } from '../ledger/unrated';
import { type Dec, D, Decimal, ZERO, fixed } from '../money/decimal';
import { formatDecimalString } from '../money/format';
import { type Period, EQUITY, RESULT } from '../profit/real';
import { dayToDate } from '../rates/rates';

type Client = PrismaClient | Prisma.TransactionClient;

export type RangeKey = '7d' | '30d' | '90d' | '12m';
export const RANGES: { key: RangeKey; label: string; long: string }[] = [
  { key: '7d', label: '7 أيام', long: 'آخر 7 أيام' },
  { key: '30d', label: '30 يوم', long: 'آخر 30 يوم' },
  { key: '90d', label: '90 يوم', long: 'آخر 90 يوم' },
  { key: '12m', label: 'سنة', long: 'آخر 12 شهر' },
];
export const rangeKey = (v: string | undefined): RangeKey => RANGES.find((r) => r.key === v)?.key ?? '30d';

export interface Bucket {
  now: Period;
  before: Period;
  /** «12/3» or «12/2026»: under the drawing. */
  tick: string;
  /** The same, in full: in the tooltip and the table. */
  label: string;
}
export interface Range {
  key: RangeKey;
  now: Period;
  before: Period;
  buckets: Bucket[];
}

const DAY = 86_400_000;
const pad = (n: number) => String(n).padStart(2, '0');
const int = (s: string) => Number.parseInt(s, 10);
const shift = (day: string, by: number) => new Date(dayToDate(day).getTime() + by * DAY).toISOString().slice(0, 10);
const short = (day: string) => `${int(day.slice(8, 10))}/${int(day.slice(5, 7))}`;
const long = (day: string) => `${short(day)}/${day.slice(0, 4)}`;
const lastOf = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).getUTCDate();

/** A range and the same length right before it, cut into the same pieces: days, weeks (90 days) or calendar months (a year). Pure: the caller passes today. */
export function rangeOf(key: RangeKey, today: string): Range {
  if (key === '12m') {
    const y = int(today.slice(0, 4)), m = int(today.slice(5, 7)), d = int(today.slice(8, 10));
    const buckets = Array.from({ length: 12 }, (_, i) => {
      const at = y * 12 + (m - 1) - (11 - i);
      const by = Math.floor(at / 12), bm = (at % 12) + 1;
      // the month we are in stops today, and so does the one it is compared with
      const month = (yy: number): Period => ({ from: `${yy}-${pad(bm)}-01`, to: `${yy}-${pad(bm)}-${pad(i === 11 ? Math.min(d, lastOf(yy, bm)) : lastOf(yy, bm))}` });
      return { now: month(by), before: month(by - 1), tick: `${bm}/${by}`, label: `شهر ${bm}/${by}` };
    });
    return { key, now: { from: buckets[0].now.from, to: today }, before: { from: buckets[0].before.from, to: buckets[11].before.to }, buckets };
  }
  const days = key === '7d' ? 7 : key === '30d' ? 30 : 90;
  const step = key === '90d' ? 7 : 1;
  const from = shift(today, 1 - days);
  const buckets: Bucket[] = [];
  // whole weeks counted back from today; the oldest piece takes what is left
  for (let end = today; end >= from; end = shift(end, -step)) {
    const start = shift(end, 1 - step) < from ? from : shift(end, 1 - step);
    buckets.unshift({
      now: { from: start, to: end },
      before: { from: shift(start, -days), to: shift(end, -days) },
      tick: short(start),
      label: start === end ? long(start) : `من ${short(start)} لحد ${long(end)}`,
    });
  }
  return { key, now: { from, to: today }, before: { from: shift(from, -days), to: shift(from, -1) }, buckets };
}

export interface Pair {
  now: string;
  before: string;
}
export interface HomeFigures {
  sales: Pair & { days: string[] };
  expenses: Pair & { days: string[] };
  profit: Pair & { days: string[] };
  /** The sales of each piece of the range, beside the same piece before. */
  chart: (Pair & { tick: string; label: string })[];
  /** False when the time before holds lines with no exchange rate: a comparison would be against a figure that is not whole. */
  comparable: boolean;
}

/** One reading of the ledger for the whole home: a sum per day and account, over the range and the time before it. */
export async function homeFigures(client: Client, r: Range): Promise<HomeFigures> {
  const rows = await client.$queryRaw<{ day: string; account: string; v: string }[]>`
    SELECT to_char(e."occurredOn", 'YYYY-MM-DD') AS day, l.account AS account, COALESCE(SUM(l."amountBase"), 0)::text AS v
    FROM journal_line l JOIN journal_entry e ON e.id = l."entryId"
    WHERE e."occurredOn" BETWEEN ${dayToDate(r.before.from)}::date AND ${dayToDate(r.now.to)}::date
      AND l.account IN (${Prisma.join(RESULT)})
      AND NOT EXISTS (SELECT 1 FROM journal_line q WHERE q."entryId" = e.id AND q.account IN (${Prisma.join(EQUITY)}))
    GROUP BY 1, 2`;
  const before = await unratedOf(client, {
    account: { in: RESULT },
    entry: { occurredOn: { gte: dayToDate(r.before.from), lte: dayToDate(r.before.to) }, lines: { none: { account: { in: EQUITY } } } },
  });
  const sum = (p: Period, account?: string): Dec =>
    rows.filter((x) => x.day >= p.from && x.day <= p.to && (!account || x.account === account)).reduce((a, x) => a.plus(D(x.v)), ZERO);
  // income is a credit (minus) in the ledger, an expense a debit; the real profit is minus all the result lines
  const of = (read: (p: Period) => Dec) => ({ now: fixed(read(r.now), 3), before: fixed(read(r.before), 3), days: r.buckets.map((b) => fixed(read(b.now), 3)) });
  const sales = (p: Period) => sum(p, 'INCOME_SALES').negated();
  return {
    sales: of(sales),
    expenses: of((p) => sum(p, 'EXPENSE')),
    profit: of((p) => sum(p).negated()),
    chart: r.buckets.map((b) => ({ tick: b.tick, label: b.label, now: fixed(sales(b.now), 3), before: fixed(sales(b.before), 3) })),
    comparable: before === null,
  };
}

/** «المصاريف حسب النوع»: the same expense lines as the figure above it, so the two always agree. At most `take` lines: the biggest by name, and the rest together in the last one. */
export async function expensesByType(client: Client, p: Period, take = 5): Promise<{ key: string; label: string; amount: string; share: string | null }[]> {
  const rows = await client.$queryRaw<{ id: string | null; v: string }[]>`
    SELECT l."expenseTypeId" AS id, COALESCE(SUM(l."amountBase"), 0)::text AS v
    FROM journal_line l JOIN journal_entry e ON e.id = l."entryId"
    WHERE e."occurredOn" BETWEEN ${dayToDate(p.from)}::date AND ${dayToDate(p.to)}::date AND l.account = 'EXPENSE'
      AND NOT EXISTS (SELECT 1 FROM journal_line q WHERE q."entryId" = e.id AND q.account IN (${Prisma.join(EQUITY)}))
    GROUP BY 1`;
  const names = new Map((await client.expenseType.findMany({ where: { id: { in: rows.flatMap((x) => (x.id ? [x.id] : [])) } }, select: { id: true, name: true } })).map((t) => [t.id, t.name]));
  const all = rows.map((x) => ({ key: x.id ?? 'none', label: (x.id && names.get(x.id)) || 'بلا نوع', v: D(x.v) })).filter((x) => !x.v.isZero()).sort((a, b) => b.v.comparedTo(a.v));
  const total = all.reduce((a, x) => a.plus(x.v), ZERO);
  const top = all.length > take ? all.slice(0, take - 1) : all;
  const rest = all.slice(top.length);
  const out = rest.length > 0 ? [...top, { key: 'rest', label: 'باقي الأنواع', v: rest.reduce((a, x) => a.plus(x.v), ZERO) }] : top;
  return out.map((x) => ({ key: x.key, label: x.label, amount: fixed(x.v, 3), share: total.greaterThan(ZERO) ? fixed(x.v.dividedBy(total).times(100), 0) : null }));
}

/** The capital of the nights of a period, oldest first: the little line of its card. */
export async function capitalNights(client: Client, p: Period): Promise<{ day: string; capital: string }[]> {
  const rows = await client.capitalSnapshot.findMany({ where: { day: { gte: dayToDate(shift(p.from, -1)), lte: dayToDate(p.to) } }, orderBy: { day: 'asc' }, select: { day: true, capital: true } });
  return rows.map((x) => ({ day: x.day.toISOString().slice(0, 10), capital: fixed(D(x.capital), 3) }));
}

export interface Change {
  /** «+4.2%» · «−3.0%». */
  text: string;
  up: boolean;
  /** For the expenses a fall is the good news. */
  good: boolean;
}

/** How much a figure moved against the time before; null when there was nothing before to measure against. */
export function changeOf(now: string, before: string, lowerIsBetter = false): Change | null {
  const a = D(now), b = D(before);
  if (b.isZero()) return null;
  const pct = a.minus(b).dividedBy(b.abs()).times(100);
  const text = fixed(pct.abs(), 1);
  const up = !pct.isNegative();
  const still = text === '0.0';
  return { text: still ? '0%' : `${up ? '+' : '−'}${formatDecimalString(text, 1)}%`, up, good: still || up !== lowerIsBetter };
}

/** An amount in a few letters for the drawing's side: «950» · «12.5 ألف» · «3 مليون». */
export function compact(value: Dec): string {
  const abs = value.abs();
  const [by, word] = abs.greaterThanOrEqualTo(D('1000000')) ? ['1000000', ' مليون'] : abs.greaterThanOrEqualTo(D('1000')) ? ['1000', ' ألف'] : ['1', ''];
  const t = value.dividedBy(D(by)).toDecimalPlaces(2);
  return `${t.toString()}${word}`;
}

/** Round steps for the side of a drawing: 1 · 2 · 2.5 · 5 × a power of ten, at least as big as `raw`. */
function niceStep(raw: Dec): Dec {
  const power = new Decimal(10).pow(raw.logarithm(10).floor());
  const f = raw.dividedBy(power);
  const nice = ['1', '2', '2.5', '5', '10'].find((n) => D(n).greaterThanOrEqualTo(f)) ?? '10';
  return D(nice).times(power);
}

export interface Axis {
  /** Each line across the drawing: its words, and its height 0 (bottom) … 1000 (top). */
  ticks: { text: string; at: number }[];
  place: (v: string) => number;
}

/** The side of a drawing that holds every value and the zero (a day of returns goes under it). No values but zeros: a flat empty drawing. */
export function axisOf(values: string[]): Axis {
  const all = values.map((v) => D(v));
  const max = all.reduce((a, b) => (b.greaterThan(a) ? b : a), ZERO);
  const min = all.reduce((a, b) => (b.lessThan(a) ? b : a), ZERO);
  const span = max.minus(min);
  const step = span.isZero() ? new Decimal(25) : niceStep(span.dividedBy(4));
  const low = min.dividedBy(step).floor();
  const high = span.isZero() ? new Decimal(4) : max.dividedBy(step).ceil();
  const count = high.minus(low);
  const at = (v: Dec) => int(v.dividedBy(step).minus(low).dividedBy(count).times(1000).toDecimalPlaces(0).toString());
  const ticks = Array.from({ length: int(count.toString()) + 1 }, (_, i) => step.times(low.plus(i)));
  return { ticks: ticks.map((t) => ({ text: compact(t), at: at(t) })), place: (v) => at(D(v)) };
}

/** The places of a little line (0…1000) between its own smallest and biggest; empty when there is nothing to draw (one point, or no change at all). */
export function sparkOf(values: string[]): number[] {
  const all = values.map((v) => D(v));
  if (all.length < 2) return [];
  const max = all.reduce((a, b) => (b.greaterThan(a) ? b : a));
  const min = all.reduce((a, b) => (b.lessThan(a) ? b : a));
  const span = max.minus(min);
  if (span.isZero()) return [];
  return all.map((v) => int(v.minus(min).dividedBy(span).times(1000).toDecimalPlaces(0).toString()));
}
