import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { capitalOf, explainCapital } from '@/core/capital/capital';
import { drillOf } from '@/core/capital/drill';
import { changeSince, checkIntegrity, openAlert, runIntegrity, takeSnapshot } from '@/core/capital/snapshot';
import { createExpense } from '@/core/expenses/expenses';
import { expensesByType, homeFigures, rangeOf } from '@/core/home/dashboard';
import { defaultUnitId } from '@/core/items/items';
import { ledgerIsBalanced } from '@/core/ledger/balance';
import { post } from '@/core/ledger/post';
import { registerLinkHandlers } from '@/core/links/handlers';
import { processInbox, receive } from '@/core/links/inbox';
import { D } from '@/core/money/decimal';
import { profitByNode } from '@/core/profit/by-node';
import { explainProfit, profitSinceLaunch, realProfit } from '@/core/profit/real';
import { dayToDate, setManualRate, todayOf } from '@/core/rates/rates';
import { statementOf } from '@/core/partners/partners';
import { receiveBatch } from '@/core/stock/receive';
import { createTransfer } from '@/core/transfers/create';
import { createWallet } from '@/core/wallets/wallets';
import { capitalOncePerDay, _resetForTests } from '@/jobs/capital-nightly';
import { hasDb, makeDb } from '../helpers/tempdb';

vi.stubEnv('ENCRYPTION_KEY', 'ab'.repeat(32));

describe.runIf(hasDb)('capital and profit on a seeded book (real Postgres)', () => {
  let h: NonNullable<Awaited<ReturnType<typeof makeDb>>>;
  let today = '', yesterday = '';
  let ctryA = '', ctryB = '', whA = '', whB = '', whA2 = '', usd = '', xaa = '', bank2 = '', goods = '', road = '';
  const c = () => h.client;
  const user = 'test-user';
  const day = (back: number) => new Date(Date.now() - back * 86_400_000).toISOString().slice(0, 10);
  let seq = 0;
  const feed = async (type: string, data: Record<string, unknown>) => {
    seq++;
    await receive(c(), 'CAP', [{ seq, type, key: `cap:${type}:${seq}`, data }]);
    const r = await processInbox(c(), 'CAP');
    const rows = await c().inbox.findMany({ where: { source: 'CAP' }, select: { type: true, status: true, error: true } });
    expect(r.stopped, JSON.stringify(rows.slice(-2))).toBe('NOTHING');
  };
  const ev = (order: string, qty: number, extra: Record<string, unknown> = {}) => ({
    order_id: `ord-${order}`, order_number: order, store_id: 'store-c1', order_item_id: `oi-${order}`, warehouse_id: whA, item_key: 'item-c', variant_key: '', qty, counter_seq: seq + 1, ...extra,
  });
  const cap = async (f: Parameters<typeof capitalOf>[1] = {}) => capitalOf(c(), f);
  const real = (from = '1970-01-01') => realProfit(c(), { from, to: today });
  const buy = (item: string, wh: string, qty: string, amount: string, on = today) =>
    receiveBatch(c(), { itemId: item, warehouseId: wh, day: on, qty, costLines: [{ costTypeId: goods, amount, walletId: usd }], proofNote: 'فاتورة ورقية' }, user);

  beforeAll(async () => {
    h = (await makeDb())!;
    registerLinkHandlers();
    today = await todayOf(c());
    yesterday = day(1);
    ctryA = (await c().country.create({ data: { code: 'XQ', name: 'بلد أ', currencyCode: 'USD', minorUnit: 2, timezone: 'UTC' } })).id;
    ctryB = (await c().country.create({ data: { code: 'XR', name: 'بلد ب', currencyCode: 'USD', minorUnit: 2, timezone: 'UTC' } })).id;
    whA = (await c().warehouse.create({ data: { id: 'wh-ca', countryId: ctryA, name: 'مخزن أ' } })).id;
    whA2 = (await c().warehouse.create({ data: { id: 'wh-ca2', countryId: ctryA, name: 'مخزن أ ثاني' } })).id;
    whB = (await c().warehouse.create({ data: { id: 'wh-cb', countryId: ctryB, name: 'مخزن ب' } })).id;
    usd = (await createWallet(c(), { name: 'بنك أ', currencyCode: 'USD', kind: 'BANK', countryId: ctryA, storeIds: [] }, user)).id;
    bank2 = (await createWallet(c(), { name: 'بنك ب', currencyCode: 'USD', kind: 'BANK', countryId: ctryB, storeIds: [] }, user)).id;
    xaa = (await createWallet(c(), { name: 'محفظة بعملة ثانية', currencyCode: 'XAA', kind: 'CASH', countryId: ctryA, storeIds: [] }, user)).id;
    goods = (await c().costType.create({ data: { name: 'بضاعة', sortOrder: 90 } })).id;
    road = (await c().costType.create({ data: { name: 'شحن بين المخازن', sortOrder: 91 } })).id;
    const unitId = await defaultUnitId(c());
    for (const [id, name] of [['item-c', 'منتج المحاسبة'], ['item-d', 'منتج ثاني']] as const) await c().item.create({ data: { id, sku: id.toUpperCase(), name, kind: 'PRODUCT', sourcing: 'READY', unitId } });
    await c().storeMirror.create({ data: { id: 'store-c1', source: 'OMS', name: 'متجر المحاسبة', currencyCode: 'USD', countryId: ctryA, status: 'ACTIVE', isSample: true } });
    await setManualRate(c(), { code: 'XAA', day: today, rate: '3', userId: user });
    await setManualRate(c(), { code: 'XAA', day: yesterday, rate: '2', userId: user });
  }, 60_000);
  afterAll(async () => h?.drop());

  it('an empty book: capital 0, no rows of consequence, the identity holds', async () => {
    const r = await cap();
    expect(r.total).toBe('0.000');
    expect(r.rows.map((x) => x.key)).toEqual(['wallets', 'finished', 'materials', 'wip', 'transit', 'receivables']);
    expect((await real()).real).toBe('0.000');
  });

  it('buy 10 at 1.000: cash profit −10, stock +10, real profit 0, and the capital stays where it was', async () => {
    await buy('item-c', whA, '10', '10');
    const p = await real();
    expect([p.cash, p.stockDelta, p.receivablesDelta, p.real]).toEqual(['-10.000', '10.000', '0.000', '0.000']);
    const r = await cap();
    expect(r.total).toBe('0.000');
    expect(r.rows.find((x) => x.key === 'finished')!.amount).toBe('10.000');
    expect(r.rows.find((x) => x.key === 'wallets')!.amount).toBe('-10.000');
  });

  it('ship 4: capital −4 and «بضاعة مشحونة» 4; deliver: the cost is booked, the grey line empties, capital stays', async () => {
    await feed('stock.shipped', ev('O1', 4));
    const s = await cap();
    expect(s.total).toBe('-4.000');
    expect(s.outside.shippedOut).toBe('4.000');
    expect((await real()).real).toBe('-4.000');
    await feed('stock.delivered', ev('O1', 4));
    const d = await cap();
    expect([d.total, d.outside.shippedOut]).toEqual(['-4.000', '0.000']);
  });

  it('delivered and on no statement yet: «مسلَّم ولسا ما إجا كشفه» expects the order’s total, from the order system’s facts', async () => {
    expect((await cap()).outside.deliveredNoStatement).toEqual({ amount: '0.000', orders: 0 }); // no facts yet → nothing to expect
    await feed('order.facts', { order_id: 'ord-O1', order_number: 'O1', store_id: 'store-c1', country_id: ctryA, currency: 'USD', state: 'DELIVERED', total: '14.000', delivery_fee: '2.000' });
    expect((await cap()).outside.deliveredNoStatement).toEqual({ amount: '14.000', orders: 1 });
    expect((await cap({ countryId: ctryB })).outside.deliveredNoStatement).toEqual({ amount: '0.000', orders: 0 });
    expect((await cap({ warehouseId: whA })).outside.deliveredNoStatement).toBeNull(); // goods only
  });

  it('statement matched, net 12: a receivable +12 lifts the capital to 8; the grey line is gone; real profit 8 = 12 − 4', async () => {
    await feed('statement.matched', { statement_id: 'stm-c1', store_id: 'store-c1', courier_code: 'C1', courier_name: 'شركة شحن', currency: 'USD', total: '12.000', orders: [{ order_id: 'ord-O1', collected: '14.000', courier_fee: '2.000', lines: [{ order_item_id: 'oi-O1', item_key: 'item-c', variant_key: '', delivered_pieces: 4 }] }] });
    const r = await cap();
    expect([r.total, r.rows.find((x) => x.key === 'receivables')!.amount]).toEqual(['8.000', '12.000']);
    expect(r.outside.deliveredNoStatement).toEqual({ amount: '0.000', orders: 0 });
    const p = await real();
    expect([p.real, p.receivablesDelta, p.check.agrees]).toEqual(['8.000', '12.000', true]);
    const n = await profitByNode(c(), { from: '1970-01-01', to: today }, 'ITEM');
    expect(n.all).toMatchObject({ income: '12.000', cost: '4.000', profit: '8.000' });
    expect(n.rows.find((x) => x.nodeId === 'item-c')).toMatchObject({ income: '12.000', cost: '4.000', profit: '8.000' });
    expect((await profitByNode(c(), { from: '1970-01-01', to: today }, 'STORE')).rows[0]).toMatchObject({ name: 'متجر المحاسبة', profit: '8.000' });
  });

  it('approved: the money lands in a wallet and the receivable closes — capital still 8, cash profit now 2, real profit still 8', async () => {
    await feed('statement.approved', { statement_id: 'stm-c1', receipts: [{ receipt_id: 'rc-c1', wallet_id: usd, amount: '12.000', currency: 'USD', occurred_on: today }], gap: '0.000', gap_explanation_code: null });
    const r = await cap();
    expect([r.total, r.rows.find((x) => x.key === 'receivables')!.amount]).toEqual(['8.000', '0.000']);
    const p = await real();
    expect([p.cash, p.stockDelta, p.receivablesDelta, p.real]).toEqual(['2.000', '6.000', '0.000', '8.000']);
  });

  it('a sound return of 1 shipped piece: capital +1 once it is back on the shelf', async () => {
    await feed('stock.shipped', ev('O2', 1));
    expect((await cap()).total).toBe('7.000');
    await feed('stock.return_received', ev('O2', 1, { to_warehouse_id: whA, sound_qty: 1, damaged_qty: 0, missing_qty: 0, courier_fee_charged: '0.000' }));
    const r = await cap();
    expect([r.total, r.outside.shippedOut]).toEqual(['8.000', '0.000']);
    expect((await real()).real).toBe('8.000');
  });

  it('a transfer with its cost leaves the capital where it was (the goods and the cost travel together)', async () => {
    const before = (await cap()).total;
    await createTransfer(c(), { fromWarehouseId: whA, toWarehouseId: whA2, lines: [{ itemId: 'item-c', qty: '2' }], costs: [{ costTypeId: road, amount: '1', walletId: usd }] } as never, user, { send: true });
    expect((await cap()).total).toBe(before);
    expect((await cap()).rows.find((x) => x.key === 'transit')!.amount).toBe('3.000'); // 2 pieces at 1.000 + the 1.000 of the road
  });

  it('filters: a country is its wallets plus its warehouses’ goods; a warehouse is goods only; the countries add up to الكل', async () => {
    await buy('item-d', whB, '5', '7.5'); // 5 at 1.5 in country B, paid from B’s bank
    const all = await cap();
    const a = await cap({ countryId: ctryA });
    const b = await cap({ countryId: ctryB });
    expect(D(a.total).plus(D(b.total)).toString()).toBe(D(all.total).toString());
    expect(b.rows.find((x) => x.key === 'finished')!.amount).toBe('7.500');
    const w = await cap({ warehouseId: whB });
    expect([w.total, w.rows.find((x) => x.key === 'wallets')!.amount]).toEqual(['7.500', '0.000']);
    expect(bank2).not.toBe('');
  });

  it('a movement dated yesterday uses yesterday’s rate; the capital of today uses today’s', async () => {
    const before = await cap();
    await c().$transaction((tx) => post(tx, { key: 'cap-test:fx:1', occurredOn: yesterday, docType: 'TEST', docId: 'fx', lines: [
      { account: 'WALLET', amount: '10.000', currencyCode: 'XAA', walletId: xaa, countryId: ctryA },
      { account: 'INCOME_OTHER', amount: '-10.000', currencyCode: 'XAA' },
    ] }));
    const mine = await realProfit(c(), { from: yesterday, to: yesterday });
    expect([mine.cash, mine.real]).toEqual(['20.000', '20.000']); // 10 × yesterday’s 2
    const now = await cap();
    expect(D(now.rows.find((x) => x.key === 'wallets')!.amount).minus(D(before.rows.find((x) => x.key === 'wallets')!.amount)).toString()).toBe('30'); // 10 × today’s 3
    expect(D(now.ledgerTotal).minus(D(before.ledgerTotal)).toString()).toBe('20'); // the frozen one stays at 20
    expect(now.unrated).toEqual([]);
    const old = await cap({ day: yesterday });
    expect(old.rows.find((x) => x.key === 'wallets')!.amount).toBe('20.000'); // yesterday: only that one movement existed, at yesterday’s rate
  });

  it('a currency with no rate that day is counted at the rate its lines were written with, and says so', async () => {
    const r = await cap({ day: day(30) });
    expect(r.unrated).toEqual([]); // nothing posted that long ago
    const old = day(5);
    await c().$transaction((tx) => post(tx, { key: 'cap-test:fx:2', occurredOn: old, docType: 'TEST', docId: 'fx2', lines: [
      { account: 'WALLET', amount: '5.000', currencyCode: 'XAA', walletId: xaa, countryId: ctryA, rate: '4' },
      { account: 'INCOME_OTHER', amount: '-5.000', currencyCode: 'XAA', rate: '4' },
    ] }));
    const at = await cap({ day: old });
    expect(at.unrated).toEqual(['XAA']);
    expect(explainCapital(at).join(' ')).toContain('ما في سعر صرف');
    await setManualRate(c(), { code: 'XAA', day: old, rate: '4', userId: user });
  });

  it('every figure explains itself, and the explanation uses the same numbers', async () => {
    const r = await cap();
    const steps = explainCapital(r);
    expect(steps.join(' ')).toContain(r.total);
    expect(steps.some((s) => s.includes(r.rows.map((x) => x.amount).join(' + ')))).toBe(true);
    const p = await real();
    expect(explainProfit(p).join(' ')).toContain(p.real);
  });

  it('the rows open: wallets, goods by product and warehouse, receivables', async () => {
    const w = await drillOf(c(), 'wallets', {}, 20);
    expect(w.rows.map((x) => x.title)).toContain('بنك أ');
    const g = await drillOf(c(), 'finished', { warehouseId: whB }, 20);
    expect(g.rows).toEqual([expect.objectContaining({ title: 'منتج ثاني', amount: '7.500' })]);
    expect((await drillOf(c(), 'finished', {}, 1)).more).toBe(true);
    expect((await drillOf(c(), 'receivables', {}, 20)).rows.every((x) => D(x.amount).isZero() === false)).toBe(true);
  });

  it('the nightly snapshot is kept once and never rewritten; the proof passes on a clean book and fails loudly when a kept night is touched', async () => {
    const s = await takeSnapshot(c(), today);
    expect((await takeSnapshot(c(), today)).id).toBe(s.id);
    expect((await ledgerIsBalanced(c())).ok).toBe(true);
    const ok = await runIntegrity(c(), today);
    expect([ok.ok, ok.problems]).toEqual([true, []]);
    expect(await openAlert(c())).toBeNull();
    await expect(c().capitalSnapshot.update({ where: { id: s.id }, data: { capital: '1' } })).rejects.toThrow();
    await expect(c().capitalSnapshot.deleteMany({})).rejects.toThrow();
    // a ledger entry added AFTER the night, dated before it, does not break last night's proof (it is posted later)
    await c().$transaction((tx) => post(tx, { key: 'cap-test:late', occurredOn: yesterday, docType: 'TEST', docId: 'late', lines: [
      { account: 'WALLET', amount: '1.000', currencyCode: 'USD', walletId: usd, countryId: ctryA },
      { account: 'INCOME_OTHER', amount: '-1.000', currencyCode: 'USD' },
    ] }));
    expect((await checkIntegrity(c())).ok).toBe(true);
    // an unbalanced book is a red alert
    await c().$executeRawUnsafe(`ALTER TABLE journal_line DISABLE TRIGGER USER`);
    const [{ id: touched }] = await c().$queryRaw<{ id: string }[]>`SELECT l.id FROM journal_line l JOIN journal_entry e ON e.id = l."entryId" WHERE l.account = 'WALLET' ORDER BY e.seq, l.pos LIMIT 1`; // the OLDEST wallet line (posted before the kept night), named once so the undo below hits the same one: by id it was random, and a line posted after the night is not part of it (the proof then misses SNAPSHOT_CHANGED)
    await c().$executeRawUnsafe(`UPDATE journal_line SET "amountBase" = "amountBase" + 1 WHERE id = '${touched}'`);
    const bad = await runIntegrity(c(), today);
    expect(bad.ok).toBe(false);
    expect(bad.problems.map((p) => p.code)).toEqual(expect.arrayContaining(['LEDGER_UNBALANCED', 'ENTRY_UNBALANCED', 'SNAPSHOT_CHANGED']));
    expect((await openAlert(c()))?.day).toBe(today);
    expect(await c().auditLog.count({ where: { action: 'integrity.failed' } })).toBe(1);
    await c().$executeRawUnsafe(`UPDATE journal_line SET "amountBase" = "amountBase" - 1 WHERE id = '${touched}'`);
    await c().$executeRawUnsafe(`ALTER TABLE journal_line ENABLE TRIGGER USER`);
    expect((await runIntegrity(c(), today)).ok).toBe(true);
    expect(await openAlert(c())).toBeNull(); // a later passing run clears it
  });

  it('the change since last month is said only once there is a night that old', async () => {
    const now = await cap();
    expect(await changeSince(c(), now.total, today, 30)).toBeNull();
    await c().$executeRawUnsafe(`ALTER TABLE capital_snapshot DISABLE TRIGGER USER`);
    await c().capitalSnapshot.create({ data: { day: dayToDate(day(31)), capital: '2', ledgerBase: '2', rows: {}, outside: {} } });
    await c().$executeRawUnsafe(`ALTER TABLE capital_snapshot ENABLE TRIGGER USER`);
    const ch = await changeSince(c(), now.total, today, 30);
    expect(ch).toEqual({ since: day(31), change: D(now.total).minus(2).toFixed(3) });
  });

  it('the job runs once a day, after its hour', async () => {
    _resetForTests();
    await c().$executeRawUnsafe(`ALTER TABLE capital_snapshot DISABLE TRIGGER USER`);
    await c().$executeRawUnsafe(`DELETE FROM capital_snapshot WHERE day = '${today}'`);
    await c().$executeRawUnsafe(`ALTER TABLE capital_snapshot ENABLE TRIGGER USER`);
    expect(await capitalOncePerDay(c(), new Date(Date.UTC(2026, 11, 10, 12, 0)))).toBe(false); // before 23:30 of the owner’s zone
    expect(await capitalOncePerDay(c(), new Date(Date.UTC(2026, 11, 10, 20, 45)))).toBe(true); // 23:45 in the owner’s zone
    expect(await capitalOncePerDay(c(), new Date(Date.UTC(2026, 11, 10, 20, 50)))).toBe(false);
  });

  it('the partners’ entitlements read the real profit since the launch', async () => {
    await c().partner.create({ data: { name: 'شريك المحاسبة', sharePercent: '100', sortOrder: 1 } });
    const p = await profitSinceLaunch(c(), today);
    const s = await statementOf(c(), p.real);
    expect(s.profitKnown).toBe(true);
    expect(s.lines[0]!.entitlement).toBe(D(p.real).isNegative() ? '0.00' : D(p.real).toFixed(2));
  });

  it('the home reads the same book: its profit is the profit screen’s, its days add up to it, and the expenses by type add up to the expenses', async () => {
    // three kinds of expense, so the breakdown has more kinds than it shows by name
    for (const [name, amount, on] of [['نوع تجريبي 1', '30', today], ['نوع تجريبي 2', '20', yesterday], ['نوع تجريبي 3', '5', today]] as const) {
      const type = (await c().expenseType.create({ data: { name, group: 'عام', defaultLevel: 'GENERAL', defaultSplit: 'EQUAL' } })).id;
      await createExpense(c(), { expenseTypeId: type, amount, walletId: usd, level: 'GENERAL', method: 'EQUAL', day: on }, user);
    }
    const add = (v: string[]) => v.reduce((a, x) => a.plus(D(x)), D('0')).toFixed(3);
    for (const key of ['7d', '30d', '90d', '12m'] as const) {
      const r = rangeOf(key, today);
      const f = await homeFigures(c(), r);
      const p = await realProfit(c(), r.now);
      expect(f.profit.now, key).toBe(p.real);
      expect(f.profit.before, key).toBe((await realProfit(c(), r.before)).real);
      for (const x of [f.sales, f.expenses, f.profit]) expect(add(x.days), key).toBe(x.now);
      expect(add(f.chart.map((x) => x.before)), key).toBe(f.sales.before);
      expect(add((await expensesByType(c(), r.now, 2)).map((x) => x.amount)), key).toBe(f.expenses.now);
    }
    // the book above sold something and paid something: the test is not comparing zeros
    const all = await homeFigures(c(), rangeOf('12m', today));
    expect(D(all.sales.now).greaterThan(D('0'))).toBe(true);
    expect(D(all.expenses.now).greaterThanOrEqualTo(D('55'))).toBe(true);
    const byType = await expensesByType(c(), rangeOf('7d', today).now, 2);
    // two lines: the biggest by its name, and the other two in one line
    expect(byType.map((x) => [x.label, x.amount])).toEqual([['نوع تجريبي 1', '30.000'], [expect.any(String), '25.000']]);
  });
});
