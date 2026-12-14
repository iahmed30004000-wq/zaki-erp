import type { Prisma, PrismaClient } from '@prisma/client';
import { type UnratedNote, unratedOf } from '../ledger/unrated';
import { D } from '../money/decimal';
import { dayToDate } from '../rates/rates';
import type { Period } from '../profit/real';

type Client = PrismaClient | Prisma.TransactionClient;

export const entryPeriod = (p: Period) => ({ occurredOn: { gte: dayToDate(p.from), lte: dayToDate(p.to) } });
export const dayRange = (p: Period) => ({ gte: dayToDate(p.from), lte: dayToDate(p.to) });
/** End of the last day, for a timestamp column. */
export const instantRange = (p: Period) => ({ gte: new Date(`${p.from}T00:00:00.000Z`), lte: new Date(`${p.to}T23:59:59.999Z`) });

/** The expenses of a period that stand (not cancelled): their ids, for reading where each landed. */
export async function liveExpenses(client: Client, p: Period, extra: Prisma.ExpenseWhereInput = {}): Promise<{ id: string; entryId: string; expenseTypeId: string; source: string; level: string; occurredOn: Date }[]> {
  const typed = await client.expense.findMany({ where: { occurredOn: dayRange(p), ...extra }, select: { id: true, entryId: true, expenseTypeId: true, source: true, level: true, occurredOn: true } });
  const cancelled = new Set((await client.journalEntry.findMany({ where: { reversalOfId: { in: typed.map((e) => e.entryId) } }, select: { reversalOfId: true } })).map((r) => r.reversalOfId));
  return typed.filter((e) => !cancelled.has(e.entryId));
}

/** `part ÷ whole` as a percent with one decimal, or null when the whole is zero. */
export function percent(part: string, whole: string): string | null {
  const w = D(whole);
  if (w.isZero()) return null;
  return D(part).dividedBy(w).times(100).toDecimalPlaces(1).toString();
}

/** Fix 1d: the expense lines of these expenses that have no rate yet — an expense with only such lines would read as zero otherwise. */
export const unratedExpenses = (client: Client, live: { entryId: string }[]): Promise<UnratedNote | null> =>
  live.length === 0 ? Promise.resolve(null) : unratedOf(client, { account: 'EXPENSE', entryId: { in: live.map((e) => e.entryId) } });
