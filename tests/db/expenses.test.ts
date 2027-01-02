import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { ledgerIsBalanced } from '@/core/ledger/balance';
import { ExpenseError } from '@/core/expenses/errors';
import { createExpense, explainExpense, listExpenses, nodeCosts, previewExpense, rebuildAllocations, rebuildCurrentMonth, voidExpense } from '@/core/expenses/expenses';
import { listStoreLinks, setStoreWarehouses } from '@/core/expenses/store-links';
import { rebuildOncePerDay, _resetForTests } from '@/jobs/rebuild-allocations';
import { D } from '@/core/money/decimal';
import { dayToDate, todayOf } from '@/core/rates/rates';
import { createWallet } from '@/core/wallets/wallets';
import { hasDb, makeDb } from '../helpers/tempdb';

vi.stubEnv('ENCRYPTION_KEY', 'ab'.repeat(32));

describe.runIf(hasDb)('expenses and their split down the levels (real Postgres)', () => {
  let h: NonNullable<Awaited<ReturnType<typeof makeDb>>>;
  let today = '';
  let month = '';
  let lastMonthDay = '';
  let c1 = '', c2 = '', c3 = '';
  let w1 = '', w2 = '';
  let wallet = '';
  let sub = '';
  const c = () => h.client;
  const user = 'test-user';
  const base = { walletId: '', level: 'GENERAL', method: 'EQUAL', day: '', expenseTypeId: '' } as const;
  const input = (over: Record<string, unknown>) => ({ ...base, walletId: wallet, expenseTypeId: sub, day: today, ...over }) as Parameters<typeof createExpense>[1];
  const at = async (m: string, level: string, id: string) => (await nodeCosts(c(), m)).get(`${level}:${id}`);

  beforeAll(async () => {
    h = (await makeDb())!;
    today = await todayOf(c());
    month = today.slice(0, 7);
    const first = dayToDate(`${month}-01`);
    lastMonthDay = new Date(first.getTime() - 86_400_000).toISOString().slice(0, 10);
    const mk = async (code: string, name: string) => (await c().country.create({ data: { code, name, currencyCode: 'USD', minorUnit: 2, timezone: 'UTC' } })).id;
    c1 = await mk('XA', 'بلد 1');
    c2 = await mk('XB', 'بلد 2');
    c3 = await mk('XC', 'بلد 3');
    w1 = (await c().warehouse.create({ data: { countryId: c1, name: 'مخزن 1' } })).id;
    w2 = (await c().warehouse.create({ data: { countryId: c1, name: 'مخزن 2' } })).id;
    await c().storeMirror.createMany({
      data: [
        { id: 'st-a', source: 'OMS', name: 'متجر أ', countryId: c1, currencyCode: 'USD', status: 'ACTIVE' },
        { id: 'st-b', source: 'OMS', name: 'متجر ب', countryId: c1, currencyCode: 'USD', status: 'ACTIVE' },
      ],
    });
    await setStoreWarehouses(c(), 'st-a', [w1], user);
    await setStoreWarehouses(c(), 'st-b', [w1], user);
    wallet = (await createWallet(c(), { name: 'محفظة المصاريف', currencyCode: 'USD', kind: 'BANK', countryId: c1, storeIds: [] }, user)).id;
    sub = (await c().expenseType.create({ data: { name: 'اشتراك تجريبي', group: 'عام', defaultLevel: 'GENERAL', defaultSplit: 'EQUAL' } })).id;
  }, 60_000);
  afterAll(async () => h?.drop());

  it("the owner's example: 100 over three countries, then 93.34 · 46.67 · 86.67 · 43.33 · 393.33", async () => {
    await createExpense(c(), input({ amount: '100' }), user);
    const country = async (id: string) => (await at(month, 'COUNTRY', id))!.total;
    expect([await country(c1), await country(c2), await country(c3)]).toEqual(['33.34', '33.33', '33.33']);
    await createExpense(c(), input({ amount: '60', level: 'COUNTRY', countryId: c1 }), user);
    expect(await country(c1)).toBe('93.34');
    expect((await at(month, 'WAREHOUSE', w1))!.total).toBe('46.67');
    expect((await at(month, 'WAREHOUSE', w2))!.total).toBe('46.67');
    await createExpense(c(), input({ amount: '40', level: 'WAREHOUSE', warehouseId: w1 }), user);
    expect((await at(month, 'WAREHOUSE', w1))!.total).toBe('86.67');
    expect((await at(month, 'STORE', 'st-a'))!.total).toBe('43.33');
    expect((await at(month, 'STORE', 'st-b'))!.total).toBe('43.34');
    await createExpense(c(), input({ amount: '150', level: 'STORE', storeId: 'st-a' }), user);
    await createExpense(c(), input({ amount: '200', level: 'STORE', storeId: 'st-a' }), user);
    expect((await at(month, 'STORE', 'st-a'))!.total).toBe('393.33');
    // the ledger stays balanced and nothing about the split touched it
    expect((await ledgerIsBalanced(c())).ok).toBe(true);
  });

  it('an expense is counted as «own» at exactly one level, and never at the one above it', async () => {
    const rows = await c().expenseAllocation.findMany({ where: { method: 'OWN' } });
    const perExpense = new Map<string, number>();
    for (const r of rows) perExpense.set(r.expenseId, (perExpense.get(r.expenseId) ?? 0) + 1);
    expect([...perExpense.values()].every((n) => n === 1)).toBe(true);
    const general = await c().expense.findFirst({ where: { level: 'GENERAL' } });
    expect(perExpense.has(general!.id)).toBe(false); // a general expense is nobody's own
    // own totals add up to the typed expenses of the levels below general: 60 + 40 + 150 + 200
    const own = [...(await nodeCosts(c(), month)).values()].reduce((a, v) => a.plus(D(v.own)), D('0'));
    expect(own.toString()).toBe('450');
  });

  it('the list shows each expense once with where it was typed; «كيف انقسم؟» names every step', async () => {
    const { rows } = await listExpenses(c());
    expect(rows).toHaveLength(5);
    const hundred = rows.find((r) => r.amount === '100.000')!;
    expect([hundred.levelLabel, hundred.where, hundred.methodLabel, hundred.voided]).toEqual(['عام', 'كل البلدان', 'بالتساوي', false]);
    const ex = await explainExpense(c(), hundred.id);
    expect(ex.rows.filter((r) => r.level === 'COUNTRY').map((r) => r.amountBase)).toEqual(['33.340000', '33.330000', '33.330000']);
    expect(ex.rows.find((r) => r.nodeId === 'st-a')!.why).toContain('بالتساوي');
  });

  it('a commission is part of what is split, and flagged in the ledger', async () => {
    const e = await createExpense(c(), input({ amount: '10', commission: '2', level: 'COUNTRY', countryId: c2 }), user);
    const lines = await c().journalLine.findMany({ where: { entryId: e.entryId } });
    expect(lines.filter((l) => l.isCommission)).toHaveLength(2);
    const ex = await explainExpense(c(), e.id);
    expect(ex.baseAmount).toBe('12.000000');
    expect(ex.rows.find((r) => r.level === 'COUNTRY')!.amountBase).toBe('12.000000');
  });

  it('PERCENT must name the children of its level and total exactly 100', async () => {
    const pct = (p: Record<string, string>) => input({ amount: '100', level: 'COUNTRY', countryId: c1, method: 'PERCENT', percents: p });
    await expect(createExpense(c(), pct({ [w1]: '60', [w2]: '39' }), user)).rejects.toThrow('مجموع النسب لازم يكون 100');
    await expect(createExpense(c(), pct({ [w1]: 'abc', [w2]: '100' }), user)).rejects.toThrow('النسبة مش مفهومة');
    const e = await createExpense(c(), pct({ [w1]: '70', [w2]: '30' }), user);
    const ex = await explainExpense(c(), e.id);
    expect(ex.rows.filter((r) => r.level === 'WAREHOUSE').map((r) => r.amountBase)).toEqual(['70.000000', '30.000000']);
    expect(ex.rows.find((r) => r.nodeId === w1)!.why).toContain('70');
    await expect(createExpense(c(), input({ amount: '5', level: 'WAREHOUSE', warehouseId: w2, method: 'PERCENT', percents: {} }), user)).rejects.toThrow('ما في تحت هالمستوى');
  });

  it('a voided expense leaves every sum, stays on the list marked, and voiding twice changes nothing', async () => {
    const before = (await at(month, 'STORE', 'st-a'))!.total;
    const e = await createExpense(c(), input({ amount: '30', level: 'STORE', storeId: 'st-a' }), user);
    expect((await at(month, 'STORE', 'st-a'))!.total).toBe(D(before).plus(30).toFixed(2));
    await expect(voidExpense(c(), e.id, '  ', user)).rejects.toThrow('اكتب سبب');
    await voidExpense(c(), e.id, 'مكرر', user);
    await voidExpense(c(), e.id, 'مكرر', user);
    expect((await at(month, 'STORE', 'st-a'))!.total).toBe(before);
    expect(await c().expenseAllocation.count({ where: { expenseId: e.id } })).toBe(0);
    const row = (await listExpenses(c())).rows.find((r) => r.id === e.id)!;
    expect([row.voided, row.voidReason]).toEqual([true, 'مكرر']);
    expect((await listExpenses(c(), { includeVoided: false })).rows.find((r) => r.id === e.id)).toBeUndefined();
    // a rebuild must not bring it back
    await rebuildAllocations(c(), month);
    expect(await c().expenseAllocation.count({ where: { expenseId: e.id } })).toBe(0);
    expect((await ledgerIsBalanced(c())).ok).toBe(true);
  });

  it('changing a store↔warehouse link rebuilds only the current month; a past month keeps what it showed', async () => {
    const old = await createExpense(c(), input({ amount: '100', level: 'WAREHOUSE', warehouseId: w1, day: lastMonthDay }), user);
    const oldMonth = lastMonthDay.slice(0, 7);
    expect((await at(oldMonth, 'STORE', 'st-b'))!.total).toBe('50.00');
    const nowBefore = (await at(month, 'STORE', 'st-b'))!.total;
    // st-b now serves from warehouse 2 only
    expect((await setStoreWarehouses(c(), 'st-b', [w2], user)).changed).toBe(true);
    expect((await setStoreWarehouses(c(), 'st-b', [w2], user)).changed).toBe(false);
    expect((await at(oldMonth, 'STORE', 'st-b'))!.total).toBe('50.00'); // frozen
    expect((await at(oldMonth, 'STORE', 'st-a'))!.total).toBe('50.00');
    expect((await at(month, 'STORE', 'st-b'))!.total).not.toBe(nowBefore); // the current month followed
    expect((await listStoreLinks(c())).find((s) => s.storeId === 'st-b')!.links.map((l) => l.warehouseName)).toEqual(['مخزن 2']);
    expect(await c().auditLog.count({ where: { action: 'store.warehouses', entityId: 'st-b' } })).toBe(2); // set at the start, then changed
    expect(old.id).toBeTruthy();
  });

  it('an unknown store, an unlinked priority or a missing warehouse is refused', async () => {
    await expect(setStoreWarehouses(c(), 'nope', [w1], user)).rejects.toBeInstanceOf(ExpenseError);
    await expect(setStoreWarehouses(c(), 'st-a', [w1, w1], user)).rejects.toThrow('مرتين');
    await expect(setStoreWarehouses(c(), 'st-a', ['nope'], user)).rejects.toThrow('مو موجود');
  });

  it('refuses a future day, a zero amount, a stopped wallet and a missing node (a missing rate now waits)', async () => {
    const next = new Date(dayToDate(today).getTime() + 3 * 86_400_000).toISOString().slice(0, 10);
    await expect(createExpense(c(), input({ amount: '5', day: next }), user)).rejects.toThrow('بالمستقبل');
    await expect(createExpense(c(), input({ amount: '0' }), user)).rejects.toThrow('أكبر من صفر');
    await expect(createExpense(c(), input({ amount: '5', level: 'COUNTRY' }), user)).rejects.toThrow('اختار البلد');
    await expect(createExpense(c(), input({ amount: '5', level: 'STORE', storeId: 'nope' }), user)).rejects.toThrow('اختار المتجر');
    const jod = (await createWallet(c(), { name: 'محفظة بعملة بلا سعر', currencyCode: 'JOD', kind: 'BANK', countryId: c1, storeIds: [] }, user)).id;
    // 1c-2: a wallet whose currency has no rate no longer refuses — the expense is saved and waits for the rate (see unrated-expense.test.ts)
    const waiting = await createExpense(c(), input({ amount: '5', walletId: jod }), user);
    expect(await c().expenseAllocation.count({ where: { expenseId: waiting.id } })).toBe(0);
    await c().wallet.update({ where: { id: wallet }, data: { isActive: false } });
    await expect(createExpense(c(), input({ amount: '5' }), user)).rejects.toThrow('موقوفة');
    await c().wallet.update({ where: { id: wallet }, data: { isActive: true } });
  });

  it('the expense row is written once: the database refuses an edit and a delete', async () => {
    const e = (await c().expense.findFirst())!;
    await expect(c().expense.update({ where: { id: e.id }, data: { note: 'تعديل' } })).rejects.toThrow();
    await expect(c().expense.delete({ where: { id: e.id } })).rejects.toThrow();
  });

  it('the preview draws the same split before anything is saved, and writes nothing', async () => {
    const before = await c().expense.count();
    const p = await previewExpense(c(), { ...input({ amount: '100' }) });
    expect(p.rows.filter((r) => r.level === 'COUNTRY').map((r) => r.amountBase)).toEqual(['33.340000', '33.330000', '33.330000']);
    expect(await c().expense.count()).toBe(before);
  });

  it('the nightly pass derives the current month again, once a day, and is safe twice', async () => {
    _resetForTests();
    await c().expenseAllocation.deleteMany({ where: { month } });
    expect(await rebuildOncePerDay(c())).toBe(true);
    expect(await rebuildOncePerDay(c())).toBe(false);
    expect(await c().expenseAllocation.count({ where: { month } })).toBeGreaterThan(0);
    const again = await rebuildCurrentMonth(c());
    expect(again.month).toBe(month);
  });

  it('an expense keeps the photo of its receipt (owner, 2/1/2027); a refused expense leaves no photo behind', async () => {
    const photo = { name: 'إيصال.jpg', mime: 'image/jpeg', bytes: new Uint8Array([255, 216, 255, 224, 1, 2, 3]) };
    const files0 = await c().proofFile.count();
    const e = await createExpense(c(), input({ amount: '7', note: 'كهربا', proof: photo }), user);
    expect(e.proofFileId).not.toBeNull();
    expect(await c().proofFile.count()).toBe(files0 + 1);
    const row = (await listExpenses(c(), { take: 50 })).rows.find((r) => r.id === e.id)!;
    expect([row.hasProof, row.note]).toEqual([true, 'كهربا']);
    await expect(createExpense(c(), input({ amount: '-1', proof: photo }), user)).rejects.toThrow();
    await expect(createExpense(c(), input({ amount: '7', proof: { ...photo, mime: 'text/html' } }), user)).rejects.toThrow('صورة');
    expect(await c().proofFile.count()).toBe(files0 + 1);
    const plain = await createExpense(c(), input({ amount: '3' }), user);
    expect(plain.proofFileId).toBeNull();
  });
});
