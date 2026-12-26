import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { ledgerIsBalanced } from '@/core/ledger/balance';
import { listPartners, listMoves, recordMove, reverseMove, savePartners, statementOf } from '@/core/partners/partners';
import { PartnerError } from '@/core/partners/errors';
import { createExpense } from '@/core/expenses/expenses';
import { setManualRate, todayOf } from '@/core/rates/rates';
import { balanceOf, createWallet } from '@/core/wallets/wallets';
import { recordMovement } from '@/core/wallets/movements';
import { profitByNode } from '@/core/profit/by-node';
import { storeSummary } from '@/core/doors/store-summary';
import { hasDb, makeDb } from '../helpers/tempdb';

vi.stubEnv('ENCRYPTION_KEY', 'ab'.repeat(32));

describe.runIf(hasDb)('partners, shares and draws (real Postgres)', () => {
  let h: NonNullable<Awaited<ReturnType<typeof makeDb>>>;
  let today = '';
  let usd = '';
  let jod = '';
  let country = '';
  const c = () => h.client;
  const user = 'test-user';
  const ids: Record<string, string> = {};
  const bal = async (id: string) => balanceOf(c(), { id, currencyCode: id === usd ? 'USD' : 'JOD' });
  const draw = (partnerId: string, amount: string, walletId = usd, kind = 'DRAW') => recordMove(c(), { partnerId, kind, walletId, amount, day: today }, user);

  beforeAll(async () => {
    h = (await makeDb())!;
    today = await todayOf(c());
    await setManualRate(c(), { day: today, code: 'JOD', rate: '1.41', userId: null });
    country = (await c().country.create({ data: { code: 'XP', name: 'بلد الشركاء', currencyCode: 'USD', minorUnit: 2, timezone: 'UTC' } })).id;
    await c().storeMirror.create({ data: { id: 'st-p', source: 'OMS', name: 'متجر الشركاء', countryId: country, currencyCode: 'USD', status: 'ACTIVE' } });
    usd = (await createWallet(c(), { name: 'دولار الشركاء', currencyCode: 'USD', kind: 'BANK', countryId: country, storeIds: [] }, user)).id;
    jod = (await createWallet(c(), { name: 'دينار الشركاء', currencyCode: 'JOD', kind: 'BANK', countryId: country, storeIds: ['st-p'] }, user)).id;
    await recordMovement(c(), { walletId: usd, type: 'OTHER_IN', amount: '1000', day: today }, user);
    await recordMovement(c(), { walletId: jod, type: 'OTHER_IN', amount: '1000', day: today }, user);
  }, 60_000);
  afterAll(async () => h?.drop());

  it('50 / 30 / 20 save, in the order typed; 50 / 30 / 19 is refused and nothing is written', async () => {
    await expect(savePartners(c(), [{ name: 'شريك أول', sharePercent: '50', isActive: true }, { name: 'شريك تاني', sharePercent: '30', isActive: true }, { name: 'شريك تالت', sharePercent: '19', isActive: true }], user)).rejects.toThrow('99');
    expect(await c().partner.count()).toBe(0);
    await savePartners(c(), [{ name: 'شريك أول', sharePercent: '50', isActive: true }, { name: 'شريك تاني', sharePercent: '30', isActive: true }, { name: 'شريك تالت', sharePercent: '20', isActive: true }], user);
    const list = await listPartners(c());
    expect(list.map((p) => [p.name, p.sharePercent.toString(), p.sortOrder])).toEqual([['شريك أول', '50', 1], ['شريك تاني', '30', 2], ['شريك تالت', '20', 3]]);
    for (const p of list) ids[p.name] = p.id;
    expect(await c().auditLog.count({ where: { action: 'partner.create' } })).toBe(3);
  });

  it('a change is judged on the whole list as it would stand: moving 5 points needs both rows', async () => {
    await expect(savePartners(c(), [{ id: ids['شريك أول'], name: 'شريك أول', sharePercent: '45', isActive: true }], user)).rejects.toThrow('95');
    await savePartners(c(), [{ id: ids['شريك أول'], name: 'شريك أول', sharePercent: '45', isActive: true }, { id: ids['شريك تاني'], name: 'شريك تاني', sharePercent: '35', isActive: true }], user);
    expect((await listPartners(c())).map((p) => p.sharePercent.toString())).toEqual(['45', '35', '20']);
    await savePartners(c(), [{ id: ids['شريك أول'], name: 'شريك أول', sharePercent: '50', isActive: true }, { id: ids['شريك تاني'], name: 'شريك تاني', sharePercent: '30', isActive: true }], user);
    // same list again changes nothing and writes no audit row
    const before = await c().auditLog.count({ where: { action: 'partner.update' } });
    await savePartners(c(), [{ id: ids['شريك أول'], name: 'شريك أول', sharePercent: '50', isActive: true }], user);
    expect(await c().auditLog.count({ where: { action: 'partner.update' } })).toBe(before);
    await expect(savePartners(c(), [{ name: 'شريك  أول', sharePercent: '0.01', isActive: false }], user)).rejects.toThrow('متشابهين');
    await expect(savePartners(c(), [{ id: 'nope', name: 'غريب', sharePercent: '1', isActive: false }], user)).rejects.toBeInstanceOf(PartnerError);
  });

  it('a draw moves the wallet and not the expenses; the base value is frozen at the day’s rate', async () => {
    const wallet0 = (await bal(usd)).toString();
    const a = await draw(ids['شريك أول']!, '100');
    expect(D100(await bal(usd))).toBe(D100(wallet0) - 100);
    const lines = await c().journalLine.findMany({ where: { entryId: a.entryId }, orderBy: { pos: 'asc' } });
    expect(lines.map((l) => [l.account, l.amount.toString(), l.partnerId ? 'partner' : l.walletId ? 'wallet' : '?'])).toEqual([['EQUITY_PARTNER', '100', 'partner'], ['WALLET', '-100', 'wallet']]);
    expect(await c().journalLine.count({ where: { entryId: a.entryId, account: 'EXPENSE' } })).toBe(0);
    // a dinar wallet: 250 JOD at 1.41 = 352.5 in the base currency, tagged with the wallet's only store and its country
    const b = await draw(ids['شريك أول']!, '250', jod);
    expect([b.amountBase.toString(), b.rate.toString(), b.storeId, b.countryId]).toEqual(['352.5', '1.41', 'st-p', country]);
    expect((await ledgerIsBalanced(c())).ok).toBe(true);
  });

  it('the statement: draws in the base currency, «—» for the entitlement until the profit is known, a debt once it is', async () => {
    const s = await statementOf(c());
    expect(s.profitKnown).toBe(false);
    const first = s.lines.find((l) => l.id === ids['شريك أول'])!;
    expect([first.draws, first.entitlement, first.broken]).toEqual(['452.50', null, null]);
    const cut = await statementOf(c(), '1000');
    const f = cut.lines.find((l) => l.id === ids['شريك أول'])!;
    // his share of 1000 is 500, he drew 452.50: 47.50 left; at a profit of 800 he is over by 52.50
    expect([f.entitlement, f.balance, f.broken]).toEqual(['500.00', '47.50', '0.00']);
    const less = (await statementOf(c(), '800')).lines.find((l) => l.id === ids['شريك أول'])!;
    expect([less.entitlement, less.balance, less.broken]).toEqual(['400.00', '-52.50', '52.50']);
    expect(cut.baseCurrency).toBe('USD');
  });

  it('a draw above the share is never refused', async () => {
    const m = await draw(ids['شريك تالت']!, '900');
    expect(m.kind).toBe('DRAW');
    const l = (await statementOf(c(), '100')).lines.find((x) => x.id === ids['شريك تالت'])!;
    expect([l.entitlement, l.broken]).toEqual(['20.00', '880.00']);
  });

  it('an injection is the mirror: the wallet gains and his draws fall', async () => {
    const before = (await statementOf(c(), '100')).lines.find((l) => l.id === ids['شريك تاني'])!.draws;
    expect(before).toBe('0.00');
    const w0 = D100(await bal(usd));
    await draw(ids['شريك تاني']!, '40', usd, 'INJECTION');
    expect(D100(await bal(usd))).toBe(w0 + 40);
    expect((await statementOf(c(), '100')).lines.find((l) => l.id === ids['شريك تاني'])!.draws).toBe('-40.00');
  });

  it('reversal restores the wallet and the statement; the row stays on the list marked; twice changes nothing', async () => {
    const w0 = D100(await bal(usd));
    const m = await draw(ids['شريك أول']!, '60');
    expect(D100(await bal(usd))).toBe(w0 - 60);
    const d0 = (await statementOf(c())).lines.find((l) => l.id === ids['شريك أول'])!.draws;
    await expect(reverseMove(c(), m.id, ' ', user)).rejects.toThrow('اكتب سبب');
    await reverseMove(c(), m.id, 'مبلغ غلط', user);
    await reverseMove(c(), m.id, 'مبلغ غلط', user);
    expect(D100(await bal(usd))).toBe(w0);
    expect((await statementOf(c())).lines.find((l) => l.id === ids['شريك أول'])!.draws).toBe((D100(d0) - 60).toFixed(2));
    const row = (await listMoves(c())).rows.find((r) => r.id === m.id)!;
    expect([row.reversed, row.reverseReason]).toEqual([true, 'مبلغ غلط']);
    expect(await c().auditLog.count({ where: { action: 'partner.reverse', entityId: m.id } })).toBe(1);
    expect((await ledgerIsBalanced(c())).ok).toBe(true);
  });

  it('a draw never touches the expenses: a wallet’s expense and a draw are two different documents', async () => {
    const type = await c().expenseType.create({ data: { name: 'مصروف الشركاء', group: 'عام', defaultLevel: 'GENERAL', defaultSplit: 'EQUAL' } });
    const e0 = await c().expenseAllocation.count();
    await createExpense(c(), { expenseTypeId: type.id, amount: '10', walletId: usd, level: 'COUNTRY', countryId: country, method: 'EQUAL', day: today }, user);
    await draw(ids['شريك أول']!, '5');
    const expenses = await c().journalLine.findMany({ where: { account: 'EXPENSE' } });
    expect(expenses.every((l) => l.partnerId === null)).toBe(true);
    expect(await c().expense.count()).toBe(1);
    expect(await c().expenseAllocation.count()).toBeGreaterThanOrEqual(e0);
  });

  it('refuses a stopped partner, a stopped wallet, a zero amount, a future day and an unknown kind', async () => {
    await savePartners(c(), [{ id: ids['شريك أول'], name: 'شريك أول', sharePercent: '30', isActive: true }, { id: ids['شريك تاني'], name: 'شريك تاني', sharePercent: '30', isActive: true }, { id: ids['شريك تالت'], name: 'شريك تالت', sharePercent: '20', isActive: true }, { name: 'شريك رابع', sharePercent: '20', isActive: true }], user);
    const fourth = (await listPartners(c())).find((p) => p.name === 'شريك رابع')!;
    await savePartners(c(), [{ id: fourth.id, name: 'شريك رابع', sharePercent: '20', isActive: false }, { id: ids['شريك أول'], name: 'شريك أول', sharePercent: '50', isActive: true }], user);
    await expect(draw(fourth.id, '5')).rejects.toThrow('موقوف');
    await expect(draw(ids['شريك أول']!, '0')).rejects.toThrow('أكبر من صفر');
    await expect(draw(ids['شريك أول']!, '5', usd, 'GIFT')).rejects.toThrow('سحب أو إيداع');
    await expect(recordMove(c(), { partnerId: ids['شريك أول']!, kind: 'DRAW', walletId: usd, amount: '5', day: '2999-01-01' }, user)).rejects.toThrow('بالمستقبل');
    await c().wallet.update({ where: { id: usd }, data: { isActive: false } });
    await expect(draw(ids['شريك أول']!, '5')).rejects.toThrow('المحفظة موقوفة');
    await c().wallet.update({ where: { id: usd }, data: { isActive: true } });
  });

  it('a draw is written on the company as a whole (decision 8 of 26/12): never split over stores, and no store’s profit moves', async () => {
    const period = { from: today, to: today };
    const before = await profitByNode(c(), period, 'STORE');
    const month = today.slice(0, 7);
    const summary0 = await storeSummary(c(), 'st-p', month);
    const m = await draw(ids['شريك تاني']!, '40', jod); // the JOD wallet has one store: the draw carries it for the wallet's own view only
    const move = await c().partnerMove.findUniqueOrThrow({ where: { id: m.id } });
    const stores = new Set((await c().journalLine.findMany({ where: { entryId: move.entryId } })).map((l) => l.storeId).filter(Boolean));
    expect(stores.size).toBeLessThanOrEqual(1);
    const after = await profitByNode(c(), period, 'STORE');
    expect(after.all).toEqual(before.all);
    expect(after.rows).toEqual(before.rows);
    const summary1 = await storeSummary(c(), 'st-p', month);
    expect(summary1.net).toBe(summary0.net);
    expect(summary1.expenses).toBe(summary0.expenses);
  });

  it('a partner’s move row is written once: the database refuses an edit and a delete', async () => {
    const m = (await c().partnerMove.findFirst())!;
    await expect(c().partnerMove.update({ where: { id: m.id }, data: { note: 'تعديل' } })).rejects.toThrow();
    await expect(c().partnerMove.delete({ where: { id: m.id } })).rejects.toThrow();
  });

  it('the wallet’s own page calls these moves by name and offers no «عكس» for them there', async () => {
    const { listMovements } = await import('@/core/wallets/movements');
    const rows = (await listMovements(c(), usd)).rows;
    expect(rows.find((r) => r.docType === 'PARTNER_DRAW')!.label).toBe('سحب شريك');
    expect(rows.find((r) => r.docType === 'PARTNER_INJECTION')!.label).toBe('إيداع شريك');
    expect(rows.find((r) => r.docType === 'EXPENSE')!.label).toBe('مصروف');
    expect(rows.filter((r) => r.docType.startsWith('PARTNER')).every((r) => !r.reversible)).toBe(true);
  });
});

const D100 = (v: { toString(): string } | string): number => Math.round(Number(typeof v === 'string' ? v : v.toString()) * 100) / 100;
