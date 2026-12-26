/**
 * Fix 1e — the rating pass, the ledger half. An «unrated» line (Fix 1a/1b) gets its rate and base figure ONCE, when a rate exists for its day:
 *   · every unrated line of an entry is rated in one go, at the rate of the ENTRY'S day (a reversal: the rate its original froze — or, when the original is
 *     still unrated, the original's day — and the mirror of the original's figure, so the pair nets to exactly zero);
 *   · a rate is read the way a posting reads it (`rateFor`: a typed rate beats a fetched one) — never a guess, never the nearest day;
 *   · the figure is `round6(amount × rate)`, the very one the database's guard demands; an entry whose rated lines would not add up to EXACTLY zero afterwards
 *     (a rounding residue of three or more lines in one currency) is left unrated and reported — this pass never invents a balancing line;
 *   · nothing is deleted or rewritten: the only update is NULL → value, the one exception migration 0021 allows.
 * The stock half (cost rows, releasing a waiting batch) is `stock/rating-pass.ts`.
 */
import { Prisma } from '@prisma/client';
import { type Dec, D, Decimal, ZERO, fixed, sum } from '../money/decimal';
import { round6 } from '../money/round';
import { dateToDay, isCode, isDay, normCode, rateFor } from '../rates/rates';

export interface EntryRated {
  entryId: string;
  /** Lines of the entry that got their figure now. */
  lines: number;
  /** The rate each currency of the entry was rated at (code → rate as written on the line). */
  rates: Record<string, string>;
  /** Set when `sweep` put a rounding residue on the entry's biggest line: the amount (base) it took. */
  swept?: string;
}

export interface EntrySkipped {
  entryId: string;
  why: 'NOT_BALANCED_AFTER_RATING';
}

export interface RateEntriesResult {
  rated: EntryRated[];
  skipped: EntrySkipped[];
  /** True when the pass stopped at its cap: run it again for the rest (each pass is its own short transaction). */
  more: boolean;
  /** The `seq` of the last entry looked at: pass it as `afterSeq` to continue (an entry left unrated on purpose is not looked at again by the same run). */
  lastSeq: string | null;
}

/** Entries one pass handles at most: each costs a lock, a read and an update per line, and the pass is one transaction. */
export const ENTRIES_PER_PASS = 200;

/** The most a rounding residue can ever be for the sweep to take it, whatever the owner typed: it is rounding (a few millionths per line), never a figure. */
export const SWEEP_CEILING = new Decimal('0.001');

/** Rates the waiting lines. `code` and `day` narrow it to what one typed rate can reach (the entry's own day, or its original's for a reversal). */
export async function rateEntries(tx: Prisma.TransactionClient, filter: { code?: string; day?: string; limit?: number; afterSeq?: string; typedOnly?: boolean; sweepMax?: Dec } = {}): Promise<RateEntriesResult> {
  const code = filter.code ? normCode(filter.code) : undefined;
  if (code !== undefined && !isCode(code)) return { rated: [], skipped: [], more: false, lastSeq: null };
  if (filter.day !== undefined && !isDay(filter.day)) return { rated: [], skipped: [], more: false, lastSeq: null };
  const byCode = code ? Prisma.sql`AND l."currencyCode" = ${code}` : Prisma.empty;
  const byDay = filter.day ? Prisma.sql`AND COALESCE(o."occurredOn", e."occurredOn") = ${filter.day}::date` : Prisma.empty;
  const limit = filter.limit ?? ENTRIES_PER_PASS;
  // the oldest first: an original is always rated before its reversal
  const after = filter.afterSeq && /^\d+$/.test(filter.afterSeq) ? Prisma.sql`AND e."seq" > ${BigInt(filter.afterSeq)}` : Prisma.empty;
  const ids = await tx.$queryRaw<{ id: string; seq: bigint }[]>`
    SELECT e."id", e."seq" FROM journal_line l JOIN journal_entry e ON e."id" = l."entryId" LEFT JOIN journal_entry o ON o."id" = e."reversalOfId"
    WHERE l."amountBase" IS NULL ${byCode} ${byDay} ${after} GROUP BY e."id", e."seq" ORDER BY e."seq" LIMIT ${limit}`;

  const rated: EntryRated[] = [];
  const skipped: EntrySkipped[] = [];
  const known = new Map<string, Dec | null>();
  const rateOn = async (day: string, cur: string) => {
    const k = `${day}|${cur}`;
    if (!known.has(k)) {
      const found = await rateFor(tx, day, cur);
      // «typed only»: a fetched rate does not rate what waits (the owner's switch)
      known.set(k, found && found.kind !== 'CARRIED' && (!filter.typedOnly || found.kind === 'MANUAL' || found.kind === 'FIXED') ? found.rate : null); // what waits is rated by a real rate only, never a carried one
    }
    return known.get(k)!;
  };

  for (const { id } of ids) {
    // two passes (or a posting) must not judge one entry at once: the second waits for the first, then reads it whole
    await tx.$executeRaw`SELECT "id" FROM journal_entry WHERE "id" = ${id} FOR NO KEY UPDATE`;
    const entry = await tx.journalEntry.findUnique({ where: { id }, include: { lines: { orderBy: { pos: 'asc' } }, reversalOf: { include: { lines: true } } } });
    if (!entry) continue;
    const day = dateToDay(entry.reversalOf ? entry.reversalOf.occurredOn : entry.occurredOn);

    const give: { id: string; rate: Dec; base: Dec; currency: string; amount: Dec; mirrored: boolean; lineRate?: Dec }[] = [];
    for (const l of entry.lines) {
      if (l.amountBase !== null) continue;
      if (code && l.currencyCode !== code) continue; // a pass for one currency leaves the others for their own rate
      const twin = entry.reversalOf?.lines.find((o) => o.pos === l.pos && o.currencyCode === l.currencyCode);
      if (twin && twin.rate !== null && twin.amountBase !== null) {
        give.push({ id: l.id, rate: D(twin.rate), base: D(twin.amountBase).negated(), currency: l.currencyCode, amount: D(l.amount), mirrored: true });
        continue;
      }
      const rate = await rateOn(day, l.currencyCode);
      if (rate === null) continue;
      give.push({ id: l.id, rate, base: round6(D(l.amount).times(rate)), currency: l.currencyCode, amount: D(l.amount), mirrored: false });
    }
    if (give.length === 0) continue;

    // what the entry would add up to afterwards — in the base currency, over every line that has its figure (the same test the database makes at commit)
    const chosen = new Map(give.map((g) => [g.id, g.base]));
    const totalOf = (): Dec => sum(entry.lines.flatMap((l) => (l.amountBase !== null ? [D(l.amountBase)] : chosen.has(l.id) ? [chosen.get(l.id)!] : [])));
    let total: Dec = totalOf();
    let swept: string | undefined;
    // the owner's switch: a residue of a few millionths goes on the entry's biggest line (never on a line mirrored from a reversal's original), once and visibly. The database guard
    // accepts only `amountBase = round6(amount × rate)`, so that one line is written with a rate a hair off the day's (12 places), chosen so its rounded figure is exactly the adjusted one.
    // not on a reversal, nor on an entry that touches a batch or a commission (their cost rows are rated from the day's rate and must stay equal to the lines)
    const sweepable = !entry.reversalOf && !entry.lines.some((l) => l.batchId || l.isCommission);
    if (sweepable && !total.equals(ZERO) && filter.sweepMax && total.abs().lessThanOrEqualTo(Decimal.min(filter.sweepMax, SWEEP_CEILING))) {
      // the biggest amount; a tie goes to the first line (`pos` order, the sort is stable)
      const biggest = give.filter((g) => !g.mirrored).sort((a, b) => b.amount.abs().comparedTo(a.amount.abs()))[0];
      if (biggest) {
        const base = biggest.base.minus(total);
        const lineRate = base.dividedBy(biggest.amount).toDecimalPlaces(12);
        // the guard also wants a rate above zero (and so a figure of the line's own sign)
        if (lineRate.greaterThan(ZERO) && !base.isZero() && base.isNegative() === biggest.amount.isNegative() && round6(biggest.amount.times(lineRate)).equals(base)) {
          chosen.set(biggest.id, base);
          biggest.base = base;
          biggest.lineRate = lineRate;
          swept = fixed(total, 6);
          total = totalOf();
        }
      }
    }
    if (!total.equals(ZERO)) {
      skipped.push({ entryId: id, why: 'NOT_BALANCED_AFTER_RATING' });
      continue;
    }
    const used: Record<string, string> = {};
    for (const g of give) {
      await tx.journalLine.update({ where: { id: g.id }, data: { rate: (g.lineRate ?? g.rate).toString(), amountBase: fixed(g.base, 6) } });
      used[g.currency] = g.rate.toString();
    }
    rated.push({ entryId: id, lines: give.length, rates: used, ...(swept ? { swept } : {}) });
  }
  return { rated, skipped, more: ids.length >= limit, lastSeq: ids.length ? String(ids[ids.length - 1]!.seq) : null };
}
