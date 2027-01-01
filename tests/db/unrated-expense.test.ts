import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { checkIntegrity, takeSnapshot } from '@/core/capital/snapshot';
import { storeSummary } from '@/core/doors/store-summary';
import { createExpense, explainExpense, listExpenses, nodeCosts, previewExpense, voidExpense, waitingExpenseCount } from '@/core/expenses/expenses';
import { ledgerIsBalanced, walletBalance } from '@/core/ledger/balance';
import { D } from '@/core/money/decimal';
import { setManualRate } from '@/core/rates/rates';
import { rateWaiting, ratingSentence } from '@/core/stock/rating-pass';
import { createWallet } from '@/core/wallets/wallets';
import { setSetting } from '@/core/settings/settings';
import { hasDb, makeDb } from '../helpers/tempdb';

vi.stubEnv('ENCRYPTION_KEY', 'ab'.repeat(32));

/**
 * Fix 1c-2 (15/12): an expense paid from a wallet whose currency has NO rate for the day is saved — the wallet is true in its own currency at once, the two lines are unrated, and the
 * expense is not spread over the tree yet (no base figure, no guess). When the rate is typed the rating pass rates the lines and spreads the month. With a rate for the day nothing changed.
 */
describe.runIf(hasDb)('an expense in a currency with no rate waits for the rate (real Postgres)', () => {
  let h: NonNullable<Awaited<ReturnType<typeof makeDb>>>;
  let syp = '', usd = '', type = '', country = '';
  const c = () => h.client;
  const user = 'test-user';
  const exp = (over: Record<string, unknown>) => ({ expenseTypeId: type, walletId: syp, level: 'STORE', storeId: 'st-z', method: 'EQUAL', day: '2026-10-05', amount: '1000', ...over }) as Parameters<typeof createExpense>[1];

  beforeAll(async () => {
    h = (await makeDb())!;
    await setSetting(h.client, 'rates.carryLastKnown', false, null); // these days have no rate on purpose: what waits for a rate is the point here, not «سعر قديم»
    await setSetting(h.client, 'rates.holdTyped', '', null); // and no typed rate is kept on, for the same reason
    country = (await c().country.create({ data: { code: 'XN', name: 'بلد المصروف', currencyCode: 'SYP', minorUnit: 0, timezone: 'UTC' } })).id;
    await c().storeMirror.create({ data: { id: 'st-z', source: 'OMS', name: 'متجر المصروف', countryId: country, currencyCode: 'SYP', status: 'ACTIVE' } });
    syp = (await createWallet(c(), { name: 'ليرة المصروف', currencyCode: 'SYP', kind: 'BANK', countryId: country, storeIds: [] }, user)).id;
    usd = (await createWallet(c(), { name: 'دولار المصروف', currencyCode: 'USD', kind: 'BANK', countryId: country, storeIds: [] }, user)).id;
    type = (await c().expenseType.create({ data: { name: 'مصروف بلا سعر', group: 'عام', defaultLevel: 'STORE', defaultSplit: 'EQUAL' } })).id;
  }, 60_000);
  afterAll(async () => h?.drop());

  it('OLD behaviour kept: a wallet in the base currency spreads at once', async () => {
    const e = await createExpense(c(), exp({ walletId: usd, amount: '50', day: '2026-10-06' }), user);
    expect((await nodeCosts(c(), '2026-10')).get('STORE:st-z')?.total).toBe('50.00');
    expect((await listExpenses(c(), { from: '2026-10-06', to: '2026-10-06' })).rows.find((r) => r.id === e.id)?.ratePending).toBe(false);
  });

  it('NEW: no rate — saved, wallet true in its own currency, not spread, said everywhere it would otherwise be short', async () => {
    const before = (await nodeCosts(c(), '2026-10')).get('STORE:st-z')?.total;
    const pv = await previewExpense(c(), exp({}));
    expect([pv.baseAmount, pv.rows.length]).toEqual([null, 0]);
    expect(pv.pendingRate).toMatch(/سعر صرف/);
    const e = await createExpense(c(), exp({ commission: '100' }), user);
    const lines = await c().journalLine.findMany({ where: { entryId: e.entryId } });
    expect(lines.map((l) => [l.account, l.currencyCode, l.rate, l.amountBase]).every((r) => r[2] === null && r[3] === null)).toBe(true);
    expect(lines).toHaveLength(4);
    expect((await walletBalance(c(), syp)).SYP).toBe('-1100.000');
    expect((await nodeCosts(c(), '2026-10')).get('STORE:st-z')?.total).toBe(before); // nothing was spread
    expect(await c().expenseAllocation.count({ where: { expenseId: e.id } })).toBe(0);
    expect((await listExpenses(c(), { from: '2026-10-05', to: '2026-10-05' })).rows.find((r) => r.id === e.id)?.ratePending).toBe(true);
    const why = await explainExpense(c(), e.id);
    expect([why.baseAmount, why.rows.length]).toEqual([null, 0]);
    // the store tile says it (published contract: the sentence goes into `formula`)
    expect((await storeSummary(c(), 'st-z', '2026-10')).formula).toMatch(/لسا ما إلها سعر صرف/);
    expect(await waitingExpenseCount(c(), '2026-10')).toBe(1);
    expect((await ledgerIsBalanced(c())).ok).toBe(true);
  });

  it('a rate typed for the day: the lines are rated, the month is spread, the sentence says so; a second pass finds nothing', async () => {
    const e = await c().expense.findFirstOrThrow({ where: { currencyCode: 'SYP', commission: { gt: 0 } } });
    const night = await takeSnapshot(c(), '2026-12-28');
    await setManualRate(c(), { day: '2026-10-05', code: 'SYP', rate: '0.001', userId: null });
    const r = await rateWaiting(c(), { code: 'SYP', day: '2026-10-05' });
    expect([r.entries, r.lines, r.expenses]).toEqual([1, 4, 1]);
    expect(ratingSentence(r)).toMatch(/وانقسم 1 مصروف/);
    // 1000 + 100 commission at 0.001 → 1.1 at the store (its own level)
    expect((await nodeCosts(c(), '2026-10')).get('STORE:st-z')?.total).toBe('51.10');
    const why = await explainExpense(c(), e.id);
    expect(why.baseAmount).toBe('1.100000');
    expect(why.rows.length).toBeGreaterThan(0);
    expect((await listExpenses(c(), { from: '2026-10-05', to: '2026-10-05' })).rows.find((x) => x.id === e.id)?.ratePending).toBe(false);
    expect(await waitingExpenseCount(c(), '2026-10')).toBe(0);
    expect((await rateWaiting(c(), {})).entries).toBe(0);
    // a night taken while it waited stays true after the rating (1c-1's stamp)
    expect(night.day.toISOString().slice(0, 10)).toBe('2026-12-28');
    expect((await checkIntegrity(c())).problems).toEqual([]);
    expect((await ledgerIsBalanced(c())).ok).toBe(true);
  });

  it('a waiting expense that is cancelled stays out of every split, and both entries are rated at one rate when it comes', async () => {
    const e = await createExpense(c(), exp({ day: '2026-10-07', amount: '300' }), user);
    const rev = await voidExpense(c(), e.id, 'غلط', user);
    await setManualRate(c(), { day: '2026-10-07', code: 'SYP', rate: '0.002', userId: null });
    expect(await waitingExpenseCount(c(), '2026-10')).toBe(0); // a cancelled waiting expense is not «waiting»
    const rep = await rateWaiting(c(), { code: 'SYP', day: '2026-10-07' });
    expect(rep.expenses).toBe(0); // nothing to spread for a cancelled expense
    const both = await c().journalLine.findMany({ where: { entryId: { in: [e.entryId, rev.id] } } });
    expect(both.every((l) => l.rate?.toString() === '0.002')).toBe(true);
    expect(both.reduce((s, l) => s.plus(D(l.amountBase!)), D('0')).toString()).toBe('0');
    expect(await c().expenseAllocation.count({ where: { expenseId: e.id } })).toBe(0);
    expect((await nodeCosts(c(), '2026-10')).get('STORE:st-z')?.total).toBe('51.10'); // unchanged
  });

  it('a waiting expense typed at the COUNTRY level is spread over its stores when rated, and the other expenses of the month keep their shares', async () => {
    const e = await createExpense(c(), exp({ level: 'COUNTRY', storeId: undefined, countryId: country, day: '2026-10-08', amount: '2000' }), user);
    const shape = (rows: { expenseId: string; level: string; nodeId: string; amountBase: { toString(): string } }[]) => rows.map((a) => `${a.expenseId}|${a.level}|${a.nodeId}|${a.amountBase.toString()}`).sort();
    const before = await c().expenseAllocation.findMany({ where: { month: '2026-10', expenseId: { not: e.id } } });
    expect(await c().expenseAllocation.count({ where: { expenseId: e.id } })).toBe(0);
    await setManualRate(c(), { day: '2026-10-08', code: 'SYP', rate: '0.001', userId: null });
    const r = await rateWaiting(c(), { code: 'SYP', day: '2026-10-08' });
    expect(r.expenses).toBe(1);
    const mine = await c().expenseAllocation.findMany({ where: { expenseId: e.id } });
    expect(mine.length).toBeGreaterThan(0);
    expect(mine.some((a) => a.level === 'STORE')).toBe(true); // it reached the store
    for (const level of new Set(mine.map((a) => a.level))) expect(mine.filter((a) => a.level === level).reduce((t, a) => t.plus(D(a.amountBase.toString())), D('0')).toFixed(2)).toBe('2.00'); // every level adds up to the amount
    const after = await c().expenseAllocation.findMany({ where: { month: '2026-10', expenseId: { not: e.id } } });
    expect(shape(after)).toEqual(shape(before)); // the pass re-split only what it rated
  });
});
