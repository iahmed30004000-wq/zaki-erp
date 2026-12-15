import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { Prisma } from '@prisma/client';
import { post, type EntryInput } from '@/core/ledger/post';
import { sumLines } from '@/core/ledger/balance';
import { capitalOf, explainCapital } from '@/core/capital/capital';
import { checkIntegrity } from '@/core/capital/snapshot';
import { commandSnapshot } from '@/core/doors/command-snapshot';
import { storeSummary } from '@/core/doors/store-summary';
import { realProfit, explainProfit } from '@/core/profit/real';
import { profitByNode } from '@/core/profit/by-node';
import { statementOf } from '@/core/partners/partners';
import { warehouseHolds } from '@/core/registry/holds';
import { totalsOf } from '@/core/wallets/wallets';
import { needsRateSentence } from '@/core/ledger/unrated';
import { setManualRate } from '@/core/rates/rates';
import { hasDb, makeDb } from '../helpers/tempdb';

vi.stubEnv('ENCRYPTION_KEY', 'ab'.repeat(32));

/**
 * Fix 1d (14/12): every reader that ADDS base figures says how many lines it could not count (`needsRate`), never a silent total.
 * Old behaviour: a ledger with every line rated reads exactly as before (`needsRate` is null). New: one unrated JOD line shows up in every total that could have held it,
 * and the two doors (store summary, command snapshot) no longer throw for the whole tile.
 */
const DAY = '2026-12-14';
const PERIOD = { from: DAY, to: DAY };

describe.runIf(hasDb)('totals count the lines that have no rate (real Postgres)', () => {
  let h: NonNullable<Awaited<ReturnType<typeof makeDb>>>;
  const c = () => h.client;
  const tx = <T,>(fn: (t: Prisma.TransactionClient) => Promise<T>) => h.client.$transaction(fn, { timeout: 30_000, maxWait: 30_000 });
  beforeAll(async () => { h = (await makeDb())!; }, 60_000);
  afterAll(async () => h?.drop());

  const entry = (key: string, lines: EntryInput['lines'], over: Partial<EntryInput> = {}): EntryInput => ({ key, occurredOn: DAY, docType: 'TEST', docId: key, lines, ...over });

  it('OLD behaviour kept: with every line rated nothing changes — no note anywhere, no warning', async () => {
    await tx((t) => post(t, entry('rated-1', [
      { account: 'WALLET', amount: '100.000', currencyCode: 'USD', walletId: 'w-usd' },
      { account: 'EQUITY_OPENING', amount: '-100.000', currencyCode: 'USD' },
    ])));
    expect((await totalsOf(c(), ['w-usd'])).needsRate).toBeNull();
    expect((await sumLines(c(), {})).needsRate).toBeNull();
    const cap = await capitalOf(c(), { day: DAY });
    expect(cap.needsRate).toBeNull();
    expect(explainCapital(cap).join(' ')).not.toMatch(/سعر صرف.*ناقص/);
    expect((await realProfit(c(), PERIOD)).needsRate).toBeNull();
    expect((await profitByNode(c(), PERIOD, 'STORE')).needsRate).toBeNull();
    expect((await statementOf(c(), null)).needsRate).toBeNull();
    expect((await storeSummary(c(), 's1', '2026-12')).formula).not.toContain('ناقص');
    expect((await checkIntegrity(c())).figures.unratedLines).toBe('0');
  });

  it('NEW: one unrated JOD line is counted by every total that could have held it', async () => {
    await tx((t) => post(t, { ...entry('unrated-1', [
      { account: 'WALLET', amount: '100.000', currencyCode: 'JOD', walletId: 'w-jod' },
      { account: 'EQUITY_OPENING', amount: '-100.000', currencyCode: 'JOD' },
    ]), allowUnrated: true }));
    const note = { lines: 1, currencies: ['JOD'] };
    const t = await totalsOf(c(), ['w-jod']);
    expect(t.needsRate).toEqual(note);
    expect(t.base).toBe('0.000000'); // not counted — and said so, never a quiet zero
    expect(t.perCurrency).toEqual([{ currencyCode: 'JOD', amount: '100.000' }]); // the wallet's own money is whole
    expect((await sumLines(c(), { walletId: 'w-jod' })).needsRate).toEqual(note);
    const cap = await capitalOf(c(), { day: DAY });
    expect(cap.needsRate).toEqual(note);
    expect(explainCapital(cap).join(' ')).toContain(needsRateSentence(note));
    expect((await realProfit(c(), PERIOD)).needsRate).toBeNull(); // an opening entry touches the owners' equity: no profit figure holds it, so no warning on the profit
    expect((await statementOf(c(), null)).needsRate).toBeNull(); // no partner line is unrated
    expect((await checkIntegrity(c())).figures.unratedLines).toBe('2');
    expect((await checkIntegrity(c())).ok).toBe(true); // an unrated entry balancing per currency is not a fault
  });

  it('a rate typed for the day: the capital counts the wallet at it (own × rate), so its note goes; the line itself waits for the rating pass (1e)', async () => {
    await setManualRate(c(), { day: DAY, code: 'JOD', rate: '1.41', userId: null });
    const cap = await capitalOf(c(), { day: DAY });
    expect(cap.needsRate).toBeNull();
    expect(cap.rows.find((r) => r.key === 'wallets')!.amount).toBe('241.000'); // 100 USD + 100 JOD × 1.41
  });

  it('the store summary and the command snapshot no longer throw on an unrated expense — they leave it out and say so', async () => {
    await tx((t) => post(t, { ...entry('unrated-exp', [
      { account: 'EXPENSE', amount: '20.000', currencyCode: 'SYP', storeId: 's1' },
      { account: 'WALLET', amount: '-20.000', currencyCode: 'SYP', walletId: 'w-syp' },
    ]), allowUnrated: true }));
    await tx((t) => post(t, { ...entry('unrated-inc', [
      { account: 'WALLET', amount: '30.000', currencyCode: 'SYP', walletId: 'w-syp' },
      { account: 'INCOME_SALES', amount: '-30.000', currencyCode: 'SYP', storeId: 's1' },
    ]), allowUnrated: true }));
    const s = await storeSummary(c(), 's1', '2026-12');
    expect(s.formula).toContain(needsRateSentence({ lines: 2, currencies: ['SYP'] })); // the SYP sales line of the store + the waiting expense line (1c-2), said in words (the contract has no field for it)
    expect(s.income).toBe('0.00');
    expect(s.tag).toBe('estimate');
    const snap = await commandSnapshot(c(), PERIOD);
    expect(snap.data.profit.formula).toContain('SYP');
    const prof = await realProfit(c(), PERIOD); // the sales and expense entries are profit: their lines are counted, the opening entries are not
    expect(prof.needsRate?.currencies).toEqual(['SYP']);
    expect(explainProfit(prof).join(' ')).toContain('ناقص');
    expect(snap.data.profit.tag).toBe('estimate');
    expect(snap.data.expenses_daily).toEqual([]); // nothing rated that day, and no zero invented for it
  });

  it('a warehouse holding a stock line with no rate is never «empty»', async () => {
    await tx((t) => post(t, { ...entry('unrated-stock', [
      { account: 'STOCK_FINISHED', amount: '5.000', currencyCode: 'SYP', warehouseId: 'wh-1' },
      { account: 'EQUITY_OPENING', amount: '-5.000', currencyCode: 'SYP' },
    ]), allowUnrated: true }));
    const holds = await warehouseHolds(c(), 'wh-1');
    expect(holds.value.isZero()).toBe(true);
    expect(holds.needsRate).toEqual({ lines: 1, currencies: ['SYP'] });
  });
});
