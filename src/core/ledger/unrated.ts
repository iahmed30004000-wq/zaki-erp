/**
 * «Unrated» ledger lines (Fix 1a, 14/12). A line written with no exchange rate for its day has `rate` and `amountBase` both NULL until a rate is typed
 * (it is rated ONCE, never edited). A reader that needs the base figure goes through `baseOf` / `rateOf`: they answer the figure, or refuse in plain words —
 * never zero, never a guess. Screens that can show «— بده سعر صرف» instead (Fix 1d) test `isRated` first.
 */
import type { Prisma, PrismaClient } from '@prisma/client';
import { type Dec, D } from '../money/decimal';
import { LedgerError } from './errors';

export interface MaybeRated {
  rate?: Prisma.Decimal | string | null;
  amountBase: Prisma.Decimal | string | null;
  currencyCode?: string;
}

export const isRated = (l: MaybeRated): boolean => l.amountBase !== null && l.rate !== null;

export const UNRATED_SENTENCE = 'في حركة بعملة بلدها لسا ما إلها سعر صرف — اكتب السعر من «أسعار الصرف» وبعدها بتنحسب';

export function baseOf(l: MaybeRated): Dec {
  if (l.amountBase === null) throw new LedgerError('UNRATED', UNRATED_SENTENCE, l.currencyCode ? { currency: l.currencyCode } : undefined);
  return D(l.amountBase);
}

export function rateOf(l: MaybeRated): Dec {
  if (l.rate === null || l.rate === undefined) throw new LedgerError('UNRATED', UNRATED_SENTENCE, l.currencyCode ? { currency: l.currencyCode } : undefined);
  return D(l.rate);
}

/**
 * Fix 1d — a base total over journal lines skips an unrated line (its `amountBase` is NULL, and SQL's SUM skips NULL without a word). So every reader that
 * adds `amountBase` carries a `needsRate` note beside its figure: how many lines were left out and in which currencies. The screen shows «⚠️ … 🔧 اكتب سعر الصرف»
 * (`NeedsRate`), never a silent total. `tests/guards/unrated-readers.test.ts` fails on a reader that sums `amountBase` without it.
 */
type Client = PrismaClient | Prisma.TransactionClient;

export interface UnratedNote {
  /** Lines the base total could not count. */
  lines: number;
  /** Their currencies, sorted. */
  currencies: string[];
  /** True when several overlapping readers were put together: the real number is this or more, never less. */
  atLeast?: boolean;
}

export const NEEDS_RATE_DASH = '— بده سعر صرف';
export const NEEDS_RATE_FIX = 'اكتب سعر الصرف';
export const NEEDS_RATE_HREF = '/admin/rates';

/** One note from per-currency counts; null when nothing was left out. */
export function noteOf(groups: { currencyCode: string; lines: number }[]): UnratedNote | null {
  const by = new Map<string, number>();
  for (const g of groups) if (g.lines > 0) by.set(g.currencyCode, (by.get(g.currencyCode) ?? 0) + g.lines);
  if (by.size === 0) return null;
  return { lines: [...by.values()].reduce((a, b) => a + b, 0), currencies: [...by.keys()].sort() };
}

/** Notes of readers over DISJOINT accounts, added up (the capital's stock, shipped-out and wallet figures). */
export function addNotes(...notes: (UnratedNote | null | undefined)[]): UnratedNote | null {
  const live = notes.filter((n): n is UnratedNote => !!n);
  if (live.length === 0) return null;
  return { lines: live.reduce((a, n) => a + n.lines, 0), currencies: [...new Set(live.flatMap((n) => n.currencies))].sort() };
}

/**
 * Notes of readers on ONE screen whose scopes may overlap (capital and profit both read stock lines): one line must never be counted twice, so the
 * count is the largest of them, marked «على الأقل», and the currencies are all of them.
 */
export function mergeNotes(...notes: (UnratedNote | null | undefined)[]): UnratedNote | null {
  const live = notes.filter((n): n is UnratedNote => !!n);
  if (live.length === 0) return null;
  return { lines: Math.max(...live.map((n) => n.lines)), currencies: [...new Set(live.flatMap((n) => n.currencies))].sort(), ...(live.length > 1 ? { atLeast: true } : {}) };
}

/** The unrated lines inside a journal-line filter, by currency. One grouped count, no row read. */
export async function unratedOf(client: Client, where: Prisma.JournalLineWhereInput): Promise<UnratedNote | null> {
  const g = await client.journalLine.groupBy({ by: ['currencyCode'], where: { AND: [where, { amountBase: null }] }, _count: { _all: true } });
  return noteOf(g.map((r) => ({ currencyCode: r.currencyCode, lines: r._count._all })));
}

/** «⚠️» sentence: what the total does not hold, and why. */
export function needsRateSentence(n: UnratedNote): string {
  return `فيه ${n.lines} حركة${n.atLeast ? ' على الأقل' : ''} بـ ${n.currencies.join('، ')} لسا ما إلها سعر صرف، فالمجموع ناقص وما انحسبت فيه`;
}
