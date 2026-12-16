/**
 * Fix 1e — the rating pass. A rate is typed (or fetched) for a day: every line that was written without a rate for that day (Fix 1a/1b) gets it, ONCE,
 * and what waited for it is finished:
 *   1. the ledger lines of the entries are rated (`ledger/rating.ts`);
 *   2. the cost rows of those entries (`batch_cost_line`) get the same rate and base figures (the database's guard allows exactly that one update);
 *   3. a batch that was waiting `costPending` because of them, and has no unrated cost row left, is priced: the total of its cost rows is its first price,
 *      settled exactly as a hand-typed first price is (`settleFirstPrice`: the share of units that already left is a price difference, the share an assembly order
 *      took goes into that order, the PRICED move and the first correction row are written).
 * Nothing is re-posted: the entries written at receipt stay the entries, rated. The pass is safe to run again (it finds nothing to do), runs under one lock, and
 * is also what the daily rate fetch ends with.
 */
import type { Prisma, PrismaClient } from '@prisma/client';
import { audit } from '../audit/log';
import { LedgerError } from '../ledger/errors';
import { type EntrySkipped, rateEntries } from '../ledger/rating';
import { D, Decimal, fixed } from '../money/decimal';
import { round6 } from '../money/round';
import { monthOf, spreadCommission } from '../ads/spread-commission';
import { rebuildAllocations, reversals } from '../expenses/expenses';
import { dateToDay, todayOf } from '../rates/rates';
import { StockError } from './errors';
import { getSetting } from '../settings/settings';
import { settleFirstPrice, totalOf } from './pricing';

type Client = PrismaClient | Prisma.TransactionClient;

export interface RatingReport {
  /** Entries that got their figures, and how many lines that was. */
  entries: number;
  lines: number;
  /** Cost rows of batches that got their rate. */
  costRows: number;
  /** Fix 1c: expenses that were saved waiting for a rate and are spread over the tree now. */
  expenses: number;
  /** Batches that left «بدون سعر» now, each with the value it carries on. */
  released: { batchId: string; number: string; valueBase: string }[];
  /** Batches whose rows are rated but which could not be priced yet, with the reason in words. */
  waiting: { batchId: string; number: string; why: string }[];
  /** Entries where the owner's rounding switch put a residue on the biggest line: the entry and the amount (base). */
  swept: { entryId: string; amount: string }[];
  /** Entries left unrated on purpose: they would not add up to zero. */
  skipped: EntrySkipped[];
  /** The pass stopped at its cap; the safe wrapper runs it again. */
  more: boolean;
  /** Where the next pass continues (`afterSeq`). */
  next: string | null;
}

export const emptyReport = (): RatingReport => ({ entries: 0, lines: 0, costRows: 0, expenses: 0, released: [], waiting: [], swept: [], skipped: [], more: false, next: null });

/** One sentence for the screen that typed the rate; null when the pass had nothing to do. */
export function ratingSentence(r: RatingReport): string | null {
  const parts: string[] = [];
  if (r.lines > 0) parts.push(`اتسعّرت ${r.lines} حركة كانت بتنتظر السعر`);
  if (r.expenses > 0) parts.push(`وانقسم ${r.expenses} مصروف على المتاجر`);
  if (r.released.length > 0) parts.push(`وانفتحت ${r.released.length} دفعة (انحسب سعرها)`);
  if (r.waiting.length > 0) parts.push(`و${r.waiting.length} دفعة لسا ما انفتحت: ${r.waiting[0]!.why}`);
  if (r.swept.length > 0) parts.push(`و${r.swept.length} قيد انحطّ كسر تقريب صغير على أكبر سطر فيه`);
  if (r.more) parts.push('وفي كمان حركات بتنتظر — اكتب السعر أو اجلب الأسعار مرة ثانية');
  if (r.skipped.length > 0) parts.push(`و${r.skipped.length} قيد انترك بلا سعر لأنو ما بيتوازن بعد التسعير — راجعه`);
  return parts.length ? parts.join('، ') : null;
}

/** Rates what waits. `code`/`day` narrow it to the rate that was just written; without them it looks at everything that waits. */
export function rateWaiting(client: Client, opts: { code?: string; day?: string; userId?: string | null; afterSeq?: string } = {}): Promise<RatingReport> {
  const run = (tx: Prisma.TransactionClient) => pass(tx, opts);
  // a bounded pass (ENTRIES_PER_PASS) in its own transaction, with room above Prisma's 5 s default for the locks and the trigger checks at commit
  return '$transaction' in client ? (client as PrismaClient).$transaction(run, { timeout: 60_000, maxWait: 10_000 }) : run(client as Prisma.TransactionClient);
}

async function pass(tx: Prisma.TransactionClient, opts: { code?: string; day?: string; userId?: string | null; afterSeq?: string }): Promise<RatingReport> {
    // one pass at a time: two typed rates at once must not both release the same batch
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('rating-pass'))`;
    const report = emptyReport();
    const typedOnly = !(await getSetting(tx, 'rates.rateWaitingByAuto'));
    const sweepMax = (await getSetting(tx, 'ledger.sweepRoundingResidue')) ? new Decimal(String(await getSetting(tx, 'ledger.roundingResidueMax'))) : undefined;
    const { rated, skipped, more, lastSeq } = await rateEntries(tx, { code: opts.code, day: opts.day, afterSeq: opts.afterSeq, typedOnly, sweepMax });
    report.skipped = skipped;
    report.swept = rated.flatMap((r) => (r.swept ? [{ entryId: r.entryId, amount: r.swept }] : []));
    report.more = more;
    report.next = more ? lastSeq : null;
    report.entries = rated.length;
    report.lines = rated.reduce((a, r) => a + r.lines, 0);

    // the cost rows of the rated entries: the same rate, the figures the guard demands (amount × rate, six places)
    const rateOfEntry = new Map(rated.map((r) => [r.entryId, r.rates]));
    const rows = rated.length ? await tx.batchCostLine.findMany({ where: { journalEntryId: { in: rated.map((r) => r.entryId) }, amountBase: null } }) : [];
    const batchIds = new Set<string>();
    // a batch whose rows were rated by an earlier pass but could not be priced then (its price-difference type was missing) is tried again
    // (only on a pass that rated something or looks at everything — a typed rate nobody waited for does not scan the batches)
    if (rated.length > 0 || !opts.code) for (const w of await tx.batch.findMany({ where: { costPending: true, costLines: { some: {}, none: { amountBase: null } } }, select: { id: true } })) batchIds.add(w.id);
    for (const row of rows) {
      const rate = rateOfEntry.get(row.journalEntryId ?? '')?.[row.currencyCode];
      if (!rate) continue;
      const commissionBase = row.commissionAmount === null ? null : fixed(round6(D(row.commissionAmount).times(rate)), 6);
      await tx.batchCostLine.update({ where: { id: row.id }, data: { rate, amountBase: fixed(round6(D(row.amount).times(rate)), 6), ...(commissionBase === null ? {} : { commissionBase }) } });
      batchIds.add(row.batchId);
      report.costRows += 1;
    }

    // expenses saved while their currency had no rate: spread them now (their month is rebuilt; the rebuild skips what still waits)
    if (rated.length > 0) {
      const found = await tx.expense.findMany({ where: { entryId: { in: rated.map((r) => r.entryId) } }, select: { id: true, entryId: true, occurredOn: true } });
      const gone = await reversals(tx, found.map((e) => e.entryId));
      const spent = found.filter((e) => !gone.has(e.entryId)); // a cancelled expense has no share to give
      const byMonth = new Map<string, string[]>();
      for (const e of spent) byMonth.set(dateToDay(e.occurredOn).slice(0, 7), [...(byMonth.get(dateToDay(e.occurredOn).slice(0, 7)) ?? []), e.id]);
      // under a savepoint: a split that cannot be drawn must not undo the rates, it waits and the next pass tries again
      await tx.$executeRawUnsafe('SAVEPOINT expense_spread');
      try {
        for (const [month, ids] of byMonth) await rebuildAllocations(tx, month, { only: ids });
        await tx.$executeRawUnsafe('RELEASE SAVEPOINT expense_spread');
        report.expenses = spent.length;
      } catch (e) {
        await tx.$executeRawUnsafe('ROLLBACK TO SAVEPOINT expense_spread');
        console.error('expense spread after rating failed', e);
      }
    }

    // an ad top-up whose commission waited for the rate: that month of the ad account is split again, now with it
    if (rated.length > 0) {
      const transfers = await tx.walletTransfer.findMany({ where: { entryId: { in: rated.map((r) => r.entryId) } }, select: { id: true } });
      const tops = transfers.length ? await tx.adTopUp.findMany({ where: { transferId: { in: transfers.map((t) => t.id) } }, select: { adWalletId: true, occurredOn: true } }) : [];
      if (tops.length > 0) {
        await tx.$executeRawUnsafe('SAVEPOINT commission_spread');
        try {
          const keys = new Set(tops.map((t) => `${monthOf(dateToDay(t.occurredOn))}|${t.adWalletId}`));
          for (const k of [...keys].sort()) { const [m, w] = k.split('|'); await spreadCommission(tx, m!, w!); }
          await tx.$executeRawUnsafe('RELEASE SAVEPOINT commission_spread');
        } catch (e) {
          await tx.$executeRawUnsafe('ROLLBACK TO SAVEPOINT commission_spread');
          console.error('commission spread after rating failed', e);
        }
      }
    }

    const day = await todayOf(tx);
    for (const batchId of [...batchIds].sort()) {
      await tx.$executeRaw`SELECT id FROM batch WHERE id = ${batchId} FOR UPDATE`;
      const batch = await tx.batch.findUniqueOrThrow({ where: { id: batchId } });
      if (!batch.costPending) continue;
      if (await tx.batchCostLine.findFirst({ where: { batchId, amountBase: null }, select: { id: true } })) continue; // another line still waits for its own rate
      // the one thing that can stop the pricing after the rates are written: the expense type the price difference is booked under (units may already have left)
      if (!D(batch.qtyOnHand).equals(D(batch.qtyIn))) {
        const name = await getSetting(tx, 'stock.priceDifferenceType');
        if (!(await tx.expenseType.findFirst({ where: { name, isActive: true }, select: { id: true } }))) {
          report.waiting.push({ batchId, number: batch.number, why: `ما في نوع مصروف اسمه «${name}» لفرق السعر — أضفه من «أنواع المصاريف» وبعدها اكتب السعر مرة ثانية` });
          continue;
        }
      }
      // one batch that cannot be priced must not undo the rates of the rest of the page: its pricing runs under a savepoint, and the failure is a sentence
      await tx.$executeRawUnsafe('SAVEPOINT price_batch');
      try {
        const item = await tx.item.findUniqueOrThrow({ where: { id: batch.itemId } });
        const total = await totalOf(tx, batchId);
        if (total.isNegative()) throw new StockError('BAD_INPUT', `سعر الدفعة ${batch.number} طلع سالب`);
        const { left } = await settleFirstPrice(tx, { batch, item, total, day, userId: opts.userId ?? null });
        await audit(tx, { userId: opts.userId ?? null, action: 'batch.price_by_rate', entity: 'Batch', entityId: batchId, after: { total: fixed(total, 6), left: fixed(left, 6), day } });
        await tx.$executeRawUnsafe('RELEASE SAVEPOINT price_batch');
        report.released.push({ batchId, number: batch.number, valueBase: fixed(left, 6) });
      } catch (e) {
        await tx.$executeRawUnsafe('ROLLBACK TO SAVEPOINT price_batch');
        console.error('rating pass: a batch could not be priced', e instanceof StockError || e instanceof LedgerError ? e.code : 'unknown');
        report.waiting.push({ batchId, number: batch.number, why: e instanceof StockError || e instanceof LedgerError ? e.message : 'ما انحسب سعرها — جرّب مرة ثانية' });
      }
    }

    if (report.entries + report.expenses + report.released.length + report.waiting.length + report.skipped.length === 0) return report; // nothing waited: nothing to write
    await audit(tx, { userId: opts.userId ?? null, action: 'rate.rating_pass', entity: 'ExchangeRate', entityId: `${opts.day ?? 'all'}:${opts.code ?? 'all'}`, after: { entries: report.entries, lines: report.lines, expenses: report.expenses, costRows: report.costRows, swept: report.swept, released: report.released.length, waiting: report.waiting.length, skipped: report.skipped.length } });
    return report;
}

/** The pass for a caller that must not fail because of it (typing a rate, the daily fetch): a failure is a sentence, the rate stays saved, and a later pass finds the rest. */
export async function rateWaitingSafely(client: Client, opts: { code?: string; day?: string; userId?: string | null } = {}): Promise<{ report: RatingReport; error?: string }> {
  const total = emptyReport();
  try {
    // a backlog bigger than one pass is finished by more passes, each its own short transaction, each continuing after the last entry the one before looked at
    let afterSeq: string | undefined;
    for (let i = 0; i < 25; i++) {
      const r = await rateWaiting(client, { ...opts, afterSeq });
      total.entries += r.entries;
      total.lines += r.lines;
      total.costRows += r.costRows;
      total.expenses += r.expenses;
      total.released.push(...r.released);
      total.waiting.push(...r.waiting);
      total.skipped.push(...r.skipped);
      total.swept.push(...r.swept);
      total.more = r.more;
      if (!r.more || !r.next) break;
      afterSeq = r.next;
    }
    return { report: total };
  } catch (e) {
    console.error('rating pass failed', e instanceof Error ? e.name : 'unknown', e instanceof StockError || e instanceof LedgerError ? e.code : ''); // the operator sees it; no amount, no entry text
    return { report: total, error: e instanceof StockError || e instanceof LedgerError ? e.message : 'السعر انحفظ، بس تسعير الحركات اللي كانت بتنتظره ما تم — جرّب مرة ثانية' };
  }
}
