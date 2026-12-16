import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createFakeOms } from '../../tools/fake-oms/oms';
import { doorAllows } from '@/core/doors/auth';
import { storeMovements } from '@/core/doors/store-movements';
import { storeSummary } from '@/core/doors/store-summary';
import { loadBasis } from '@/core/expenses/basis';
import { defaultUnitId } from '@/core/items/items';
import { OMS } from '@/core/links/contract';
import { registerLinkHandlers } from '@/core/links/handlers';
import { processInbox, receive } from '@/core/links/inbox';
import { pullEvents } from '@/core/links/pull';
import { saveLink } from '@/core/links/state';
import { D } from '@/core/money/decimal';
import { setManualRate, todayOf } from '@/core/rates/rates';
import { putSecret } from '@/core/settings/settings';
import { listReceivables } from '@/core/damage/view';
import { createWallet } from '@/core/wallets/wallets';
import { listMovements } from '@/core/wallets/movements';
import { ledgerIsBalanced } from '@/core/ledger/balance';
import { hasDb, makeDb } from '../helpers/tempdb';

vi.stubEnv('ENCRYPTION_KEY', 'ab'.repeat(32));

const KEY = 'test-fake-oms-key-ABCD1234';
const URL_ = 'http://127.0.0.1:4010';
const fake = createFakeOms({ key: KEY });
vi.stubGlobal('fetch', fake.fetch);

describe.runIf(hasDb)('the money link, from the ERP’s side (real Postgres, stand-in order system)', () => {
  let h: NonNullable<Awaited<ReturnType<typeof makeDb>>>;
  let today = '';
  let w1 = '', w2 = '', w3 = '';
  const c = () => h.client;
  const user = 'test-user';
  const acct = async (account: string, extra: Record<string, unknown> = {}) => D((await c().journalLine.aggregate({ where: { account, ...extra }, _sum: { amountBase: true } }))._sum.amountBase ?? '0').toString();
  let seq = 0;
  const feed = async (type: string, data: Record<string, unknown>) => {
    seq++;
    await receive(c(), 'MNY', [{ seq, type, key: `mny:${type}:${seq}`, data }]);
    return processInbox(c(), 'MNY');
  };
  const skipStuck = () => c().inbox.updateMany({ where: { source: 'MNY', status: 'PENDING' }, data: { status: 'SKIPPED' } });
  const line = (oi: string, item: string, pieces: number) => ({ order_item_id: oi, item_key: item, variant_key: '', delivered_pieces: pieces });
  const matched = (id: string, orders: Record<string, unknown>[], total: string, store = 'store-a1') => ({ statement_id: id, store_id: store, courier_code: 'C1', courier_name: 'شركة شحن تجريبية', currency: 'USD', total, orders });
  const share = async (id: string, item: string) => D((await c().statementShare.aggregate({ where: { posting: { omsStatementId: id }, itemId: item }, _sum: { netAmount: true } }))._sum.netAmount ?? '0').toString();
  const walletBal = async (id: string) => D((await c().journalLine.aggregate({ where: { account: 'WALLET', walletId: id }, _sum: { amount: true } }))._sum.amount ?? '0').toString();
  const recv = async (id: string) => c().receivable.findUniqueOrThrow({ where: { id: (await c().statementPosting.findUniqueOrThrow({ where: { omsStatementId: id } })).receivableId! } });

  beforeAll(async () => {
    h = (await makeDb())!;
    registerLinkHandlers();
    today = await todayOf(c());
    const country = (await c().country.create({ data: { code: 'XM', name: 'بلد المال', currencyCode: 'USD', minorUnit: 2, timezone: 'UTC' } })).id;
    const unitId = await defaultUnitId(c());
    for (const id of ['item-1', 'item-2']) await c().item.create({ data: { id, sku: id.toUpperCase(), name: `منتج ${id}`, kind: 'PRODUCT', sourcing: 'READY', unitId } });
    await c().storeMirror.createMany({
      data: [
        { id: 'store-a1', source: OMS, name: 'متجر أ', currencyCode: 'USD', status: 'ACTIVE', isSample: true },
        { id: 'store-b1', source: OMS, name: 'متجر ب', currencyCode: 'USD', status: 'ACTIVE', isSample: true },
      ],
    });
    w1 = (await createWallet(c(), { name: 'بنك المتجر أ', currencyCode: 'USD', kind: 'BANK', countryId: country, storeIds: ['store-a1'] }, user)).id;
    w2 = (await createWallet(c(), { name: 'نقد المتجر أ', currencyCode: 'USD', kind: 'CASH', countryId: country, storeIds: ['store-a1'] }, user)).id;
    w3 = (await createWallet(c(), { name: 'بنك المتجر ب', currencyCode: 'USD', kind: 'BANK', countryId: country, storeIds: ['store-b1'] }, user)).id;
    await c().expenseType.create({ data: { name: 'مصروف المتجر التجريبي', group: 'عام', defaultLevel: 'STORE', defaultSplit: 'EQUAL' } });
    await setManualRate(c(), { code: 'XAA', day: today, rate: '1', userId: user });
    // the stand-in dates its events by the UTC day, the business day follows the timezone setting: for a few hours each evening they differ, so the rate is there for both
    const utcDay = new Date().toISOString().slice(0, 10);
    if (utcDay !== today) await setManualRate(c(), { code: 'XAA', day: utcDay, rate: '1', userId: user });
  }, 60_000);
  afterAll(async () => h?.drop());

  it('a statement matched: a receivable «مستحق على شركة الشحن» and income per product by pieces (collected 30, fee 3, A × 2 + B × 1 → 18 and 9)', async () => {
    const r = await feed('statement.matched', matched('stm-1', [
      { order_id: 'o1', collected: '30.000', courier_fee: '3.000', lines: [line('o1a', 'item-1', 2), line('o1b', 'item-2', 1)] },
      { order_id: 'o2', collected: '14.000', courier_fee: '2.000', lines: [line('o2a', 'item-1', 1)] },
      { order_id: 'o3', collected: '14.000', courier_fee: '0.000', lines: [line('o3a', 'item-2', 1)] },
    ], '53.000'));
    expect(r.stopped).toBe('NOTHING');
    expect((await c().statementShare.findUniqueOrThrow({ where: { postingId_omsOrderItemId: { postingId: (await c().statementPosting.findUniqueOrThrow({ where: { omsStatementId: 'stm-1' } })).id, omsOrderItemId: 'o1a' } } })).netAmount.toString()).toBe('18');
    expect(await share('stm-1', 'item-1')).toBe('30'); // 18 + 12
    expect(await share('stm-1', 'item-2')).toBe('23'); // 9 + 14
    const rc = await recv('stm-1');
    expect([rc.kind, rc.status, rc.amount.toString(), rc.debtorKind]).toEqual(['COURIER_STATEMENT', 'OPEN', '53', 'COURIER']);
    expect(await acct('RECEIVABLE_COURIER')).toBe('53');
    expect(await acct('INCOME_SALES')).toBe('-53');
    expect(await acct('INCOME_SALES', { itemId: 'item-1' })).toBe('-30');
    expect((await ledgerIsBalanced(c())).ok).toBe(true);
    const listed = await listReceivables(c(), { tab: 'OPEN', kind: 'COURIER' });
    expect(listed.rows.map((x) => x.amount)).toContain('53');
  });

  it('the same statement again posts nothing; a statement whose total disagrees with its orders is refused', async () => {
    const entries = await c().journalEntry.count();
    await feed('statement.matched', matched('stm-1', [
      { order_id: 'o1', collected: '30.000', courier_fee: '3.000', lines: [line('o1a', 'item-1', 2), line('o1b', 'item-2', 1)] },
      { order_id: 'o2', collected: '14.000', courier_fee: '2.000', lines: [line('o2a', 'item-1', 1)] },
      { order_id: 'o3', collected: '14.000', courier_fee: '0.000', lines: [line('o3a', 'item-2', 1)] },
    ], '53.000'));
    expect(await c().journalEntry.count()).toBe(entries);
    expect(await c().statementPosting.count()).toBe(1);
    const bad = await feed('statement.matched', matched('stm-bad', [{ order_id: 'ob', collected: '10.000', courier_fee: '1.000', lines: [line('oba', 'item-1', 1)] }], '10.000'));
    expect(bad.stopped).toBe('STUCK');
    await skipStuck();
    expect(await c().statementPosting.count()).toBe(1);
  });

  it('a correction BEFORE approval changes the open receivable by the difference, as its own entry', async () => {
    const before = await c().journalEntry.count();
    await feed('statement.order_corrected', { statement_id: 'stm-1', order_id: 'o2', collected: '16.000', courier_fee: '2.000', lines: [line('o2a', 'item-1', 1)] });
    expect(await c().journalEntry.count()).toBe(before + 1);
    expect((await recv('stm-1')).amount.toString()).toBe('55');
    expect(await acct('RECEIVABLE_COURIER')).toBe('55');
    expect(await share('stm-1', 'item-1')).toBe('32');
    // the same corrected figures again: nothing
    await feed('statement.order_corrected', { statement_id: 'stm-1', order_id: 'o2', collected: '16.000', courier_fee: '2.000', lines: [line('o2a', 'item-1', 1)] });
    expect(await c().journalEntry.count()).toBe(before + 1);
    // back to what it was, so the next test reads 53
    await feed('statement.order_corrected', { statement_id: 'stm-1', order_id: 'o2', collected: '14.000', courier_fee: '2.000', lines: [line('o2a', 'item-1', 1)] });
    expect((await recv('stm-1')).amount.toString()).toBe('53');
  });

  it('approved: two receipts into two wallets clear the one receivable; a replay posts once', async () => {
    const data = { statement_id: 'stm-1', receipts: [
      { receipt_id: 'rc-1', wallet_id: w1, amount: '40.000', currency: 'USD', occurred_on: today },
      { receipt_id: 'rc-2', wallet_id: w2, amount: '13.000', currency: 'USD', occurred_on: today },
    ], gap: '0.000', gap_explanation_code: null };
    await feed('statement.approved', data);
    expect(await walletBal(w1)).toBe('40');
    expect(await walletBal(w2)).toBe('13');
    expect(await acct('RECEIVABLE_COURIER')).toBe('0');
    const rc = await recv('stm-1');
    expect([rc.status, rc.settledAmount?.toString()]).toEqual(['SETTLED', '53']);
    expect((await c().statementPosting.findUniqueOrThrow({ where: { omsStatementId: 'stm-1' } })).state).toBe('APPROVED');
    const entries = await c().journalEntry.count();
    await feed('statement.approved', data);
    expect(await c().journalEntry.count()).toBe(entries);
    expect(await walletBal(w1)).toBe('40');
    expect((await ledgerIsBalanced(c())).ok).toBe(true);
  });

  it('a correction AFTER approval posts only the difference and opens a receivable of its own (here: we hold 6 the courier did not collect)', async () => {
    const before = await acct('INCOME_SALES');
    const entries = await c().journalEntry.count();
    // order 1: the courier collected 24 instead of 30 (a partial delivery after approval)
    await feed('statement.order_corrected', { statement_id: 'stm-1', order_id: 'o1', collected: '24.000', courier_fee: '3.000', lines: [line('o1a', 'item-1', 2), line('o1b', 'item-2', 1)] });
    expect(await c().journalEntry.count()).toBe(entries + 1);
    expect(D(await acct('INCOME_SALES')).minus(D(before)).toString()).toBe('6'); // income lowered by 6 (credits are negative)
    const open = await c().receivable.findMany({ where: { kind: 'COURIER_STATEMENT', status: 'OPEN' } });
    expect(open.map((r) => r.amount.toString())).toEqual(['-6']);
    expect(await acct('RECEIVABLE_COURIER')).toBe('-6');
    expect(await share('stm-1', 'item-1')).toBe('26'); // o1a 14 + o2a 12
    expect(await share('stm-1', 'item-2')).toBe('21'); // o1b 7 + o3a 14
  });

  it('receipts 95 of 100 with a reason: the 5 go to «فرق تحصيل»; more received than owed is other income', async () => {
    await feed('statement.matched', matched('stm-2', [{ order_id: 'p1', collected: '103.000', courier_fee: '3.000', lines: [line('p1a', 'item-1', 4)] }], '100.000'));
    await feed('statement.approved', { statement_id: 'stm-2', receipts: [{ receipt_id: 'rc-3', wallet_id: w1, amount: '95.000', currency: 'USD', occurred_on: today }], gap: '5.000', gap_explanation_code: 'courier_short' });
    const type = await c().expenseType.findUniqueOrThrow({ where: { name: 'فرق تحصيل' } });
    expect(await acct('EXPENSE', { expenseTypeId: type.id })).toBe('5');
    const p = await c().statementPosting.findUniqueOrThrow({ where: { omsStatementId: 'stm-2' } });
    expect([p.gap.toString(), p.gapCode, p.receivedTotal.toString()]).toEqual(['5', 'courier_short', '95']);
    expect((await c().receivable.findUniqueOrThrow({ where: { id: p.receivableId! } })).status).toBe('SETTLED');
    await feed('statement.matched', matched('stm-3', [{ order_id: 'q1', collected: '10.000', courier_fee: '0.000', lines: [line('q1a', 'item-2', 1)] }], '10.000'));
    const other = await acct('INCOME_OTHER');
    await feed('statement.approved', { statement_id: 'stm-3', receipts: [{ receipt_id: 'rc-4', wallet_id: w2, amount: '10.500', currency: 'USD', occurred_on: today }], gap: '-0.500', gap_explanation_code: null });
    expect(D(await acct('INCOME_OTHER')).minus(D(other)).toString()).toBe('-0.5');
    expect(await acct('RECEIVABLE_COURIER')).toBe('-6'); // only the correction of stm-1 is still open
    expect((await ledgerIsBalanced(c())).ok).toBe(true);
  });

  it('a partial delivery splits over the DELIVERED pieces', async () => {
    await feed('statement.matched', matched('stm-4', [{ order_id: 'r1', collected: '20.000', courier_fee: '2.000', lines: [line('r1a', 'item-1', 3), line('r1b', 'item-2', 0), line('r1c', 'item-2', 3)] }], '18.000'));
    expect(await share('stm-4', 'item-1')).toBe('9');
    expect(await share('stm-4', 'item-2')).toBe('9');
  });

  it('an approval for a statement never announced as matched books both from its payload; without its orders it waits', async () => {
    const early = await feed('statement.approved', { statement_id: 'stm-5', receipts: [{ receipt_id: 'rc-5', wallet_id: w1, amount: '12.000', currency: 'USD', occurred_on: today }], gap: '0.000', gap_explanation_code: null });
    expect(early.stopped).toBe('STUCK');
    await skipStuck();
    expect(await c().statementPosting.count({ where: { omsStatementId: 'stm-5' } })).toBe(0);
    const w = await walletBal(w1);
    await feed('statement.approved', {
      statement_id: 'stm-6', store_id: 'store-a1', courier_code: 'C1', courier_name: 'شركة شحن تجريبية', currency: 'USD',
      orders: [{ order_id: 's1', collected: '15.000', courier_fee: '3.000', lines: [line('s1a', 'item-1', 1)] }],
      receipts: [{ receipt_id: 'rc-6', wallet_id: w1, amount: '12.000', currency: 'USD', occurred_on: today }], gap: '0.000', gap_explanation_code: null,
    });
    const p = await c().statementPosting.findUniqueOrThrow({ where: { omsStatementId: 'stm-6' } });
    expect([p.state, p.total.toString()]).toEqual(['APPROVED', '12']);
    expect(D(await walletBal(w1)).minus(D(w)).toString()).toBe('12');
  });

  it('cash taken by hand for an order: the wallet and the income per product, no receivable', async () => {
    const recvs = await c().receivable.count();
    const w = await walletBal(w2);
    await feed('collection.recorded', { order_id: 'h1', store_id: 'store-a1', wallet_id: w2, amount: '10.000', currency: 'USD', occurred_on: today, lines: [line('h1a', 'item-1', 2), line('h1b', 'item-2', 1)] });
    expect(D(await walletBal(w2)).minus(D(w)).toString()).toBe('10');
    expect(await c().receivable.count()).toBe(recvs);
    const shares = await c().statementShare.findMany({ where: { omsOrderId: 'h1' }, orderBy: { omsOrderItemId: 'asc' } });
    expect(shares.map((s) => s.netAmount.toString())).toEqual(['6.667', '3.333']); // 10.000 over 2 + 1 pieces
  });

  it('an expense typed in the order system lands on its wallet with its store, once; voided → reversed; never sent back', async () => {
    const type = (await c().expenseType.findUniqueOrThrow({ where: { name: 'مصروف المتجر التجريبي' } })).id;
    const data = { expense_id: 'x-1', store_id: 'store-a1', country_id: 'ctry-a', type_id: type, amount: '12.500', currency: 'USD', wallet_id: w1, commission_amount: '0.250', occurred_on: today, note: 'مصروف تجريبي' };
    const w = await walletBal(w1);
    await feed('expense.recorded', data);
    await feed('expense.recorded', data);
    const rows = await c().expense.findMany({ where: { source: 'STORE', sourceRef: 'x-1' } });
    expect(rows).toHaveLength(1);
    expect([rows[0]!.level, rows[0]!.storeId, rows[0]!.commission.toString()]).toEqual(['STORE', 'store-a1', '0.25']);
    expect(D(await walletBal(w1)).minus(D(w)).toString()).toBe('-12.75');
    const moves = await listMovements(c(), w1, { storeId: 'store-a1' });
    expect(moves.rows.some((m) => m.docType === 'EXPENSE' && m.net === '-12.750')).toBe(true);
    expect(await c().outbox.count({ where: { path: { contains: 'expense' } } })).toBe(0);
    await feed('expense.voided', { expense_id: 'x-1' });
    expect(D(await walletBal(w1)).minus(D(w)).toString()).toBe('0');
    const gone = await feed('expense.voided', { expense_id: 'never-seen' });
    expect(gone.stopped).toBe('STUCK');
    await skipStuck();
  });

  it('one payout event → one expense of the right type, carrying a role and never a name', async () => {
    const data = { payout_id: 'pay-9', kind: 'COMMISSION', store_id: 'store-a1', wallet_id: w1, amount: '30.000', currency: 'USD', period: '2026-12', role: 'مؤكد طلبات' };
    await feed('payout.requested', data);
    await feed('payout.requested', data);
    await feed('payout.requested', { ...data, payout_id: 'pay-10', kind: 'PAYSLIP', role: 'مدير' });
    const rows = await c().expense.findMany({ where: { source: 'PAYOUT' }, orderBy: { sourceRef: 'asc' } });
    expect(rows.map((r) => [r.sourceRef, r.level, r.note])).toEqual([['pay-10', 'STORE', expect.stringContaining('مدير')], ['pay-9', 'STORE', expect.stringContaining('مؤكد طلبات')]]);
    const types = await c().expenseType.findMany({ where: { id: { in: rows.map((r) => r.expenseTypeId) } }, orderBy: { name: 'asc' } });
    expect(types.map((t) => t.name)).toEqual(['رواتب', 'عمولات موظفين']);
  });

  it('store-movements returns only this store’s rows on its own wallets', async () => {
    const type = (await c().expenseType.findUniqueOrThrow({ where: { name: 'مصروف المتجر التجريبي' } })).id;
    await feed('expense.recorded', { expense_id: 'x-b', store_id: 'store-b1', country_id: 'ctry-a', type_id: type, amount: '7.000', currency: 'USD', wallet_id: w3, commission_amount: '0.000', occurred_on: today, note: null });
    const a = await storeMovements(c(), { storeId: 'store-a1' });
    const b = await storeMovements(c(), { storeId: 'store-b1' });
    expect(a.items.every((i) => [w1, w2].includes(i.wallet_id))).toBe(true);
    expect(b.items.map((i) => [i.wallet_id, i.direction, i.amount])).toEqual([[w3, 'OUT', '7.000']]);
    expect(a.items.some((i) => i.amount === '7.000')).toBe(false);
    expect((await storeMovements(c(), { storeId: 'store-none' })).items).toEqual([]);
    // paging: one at a time, newest first, nothing repeated
    const first = await storeMovements(c(), { storeId: 'store-a1', limit: 1 });
    expect(first.next_cursor).not.toBeNull();
    const second = await storeMovements(c(), { storeId: 'store-a1', limit: 1, cursor: first.next_cursor });
    expect(second.items[0]).not.toEqual(first.items[0]);
  });

  it('store-summary gives the net with its formula; the door answers only a key typed once and sealed', async () => {
    const s = await storeSummary(c(), 'store-a1', today.slice(0, 7));
    expect(D(s.income).greaterThan(D('0'))).toBe(true);
    expect(s.formula).toContain(s.net);
    expect(D(s.net).toString()).toBe(D(s.income).minus(D(s.cogs)).minus(D(s.expenses)).toString());
    const req = (key?: string) => new Request('http://erp.test/api/v1/store-movements?store_id=store-a1', { headers: key ? { authorization: `Bearer ${key}` } : {} });
    expect(await doorAllows(c(), req('whatever'), 'oms.read')).toBe(false); // no key typed yet
    await putSecret(c(), 'door.oms.read', 'test-door-key-oms-READ0001', user);
    expect(await doorAllows(c(), req('test-door-key-oms-READ0001'), 'oms.read')).toBe(true);
    expect(await doorAllows(c(), req('test-door-key-oms-WRONG999'), 'oms.read')).toBe(false);
    expect(await doorAllows(c(), req(), 'oms.read')).toBe(false);
  });

  it('BY_SALES and BY_ORDERS now weigh what the statements booked', async () => {
    const b = await loadBasis(c(), today.slice(0, 7));
    expect(D(b.storeSales['store-a1'] ?? '0').greaterThan(D('0'))).toBe(true);
    expect(Number.parseInt(b.storeOrders['store-a1'] ?? '0', 10)).toBeGreaterThanOrEqual(6);
    expect(b.storeSales['store-b1']).toBeUndefined();
    expect(D(b.itemSales['store-a1:item-1'] ?? '0').greaterThan(D('0'))).toBe(true);
  });

  it('the stand-in plays a statement of three orders (one with two products): receivable, wallets, income by pieces', async () => {
    await c().wallet.create({ data: { id: 'wal-1', name: 'محفظة المحاكي ١', currencyCode: 'XAA', kind: 'BANK', countryId: (await c().country.findFirstOrThrow()).id } });
    await c().wallet.create({ data: { id: 'wal-2', name: 'محفظة المحاكي ٢', currencyCode: 'XAA', kind: 'CASH', countryId: (await c().country.findFirstOrThrow()).id } });
    await saveLink(c(), OMS, { url: URL_, key: KEY, signing: 'test-fake-oms-signing-WXYZ9876', enabled: true }, null);
    await c().systemLink.update({ where: { code: OMS }, data: { standIn: true } });
    await pullEvents(c(), { fetcher: fake.fetch });
    await processInbox(c(), OMS); // the opening of the stand-in (stores)
    const id = fake.playStatement();
    await pullEvents(c(), { fetcher: fake.fetch });
    const r = await processInbox(c(), OMS);
    expect(r.stopped).toBe('NOTHING');
    const p = await c().statementPosting.findUniqueOrThrow({ where: { omsStatementId: id } });
    expect([p.state, p.total.toString(), p.currencyCode, p.storeId]).toEqual(['APPROVED', '53', 'XAA', 'store-a1']);
    expect(await walletBal('wal-1')).toBe('40');
    expect(await walletBal('wal-2')).toBe('13');
    expect(await share(id, 'item-1')).toBe('30');
    expect(await share(id, 'item-2')).toBe('23');
  });

  it('an expense from the order system in a currency with no rate saves and waits for the rate; it never stops the link', async () => {
    const type = (await c().expenseType.findUniqueOrThrow({ where: { name: 'مصروف المتجر التجريبي' } })).id;
    const ctry = (await c().country.findFirstOrThrow({ where: { code: 'XM' } })).id;
    const norate = (await createWallet(c(), { name: 'محفظة بلا سعر', currencyCode: 'QQQ', kind: 'CASH', countryId: ctry, storeIds: ['store-a1'] }, user)).id;
    const r = await feed('expense.recorded', { expense_id: 'x-norate', store_id: 'store-a1', country_id: 'ctry-a', type_id: type, amount: '40.00', currency: 'QQQ', wallet_id: norate, commission_amount: '0.00', occurred_on: today, note: null });
    expect(r.stopped).toBe('NOTHING');
    const row = await c().expense.findFirstOrThrow({ where: { source: 'STORE', sourceRef: 'x-norate' } });
    const waiting = await c().journalLine.count({ where: { entryId: row.entryId, account: 'EXPENSE', amountBase: null } });
    expect(waiting).toBe(1); // booked in its own currency, waiting for a rate
    expect(await walletBal(norate)).toBe('-40');
  });

  it('a statement with no money-carrying order (all parcels returned) is booked empty and approved, never stuck', async () => {
    const r = await feed('statement.matched', matched('stm-empty', [], '0.000'));
    expect(r.stopped).toBe('NOTHING');
    const p = await c().statementPosting.findUniqueOrThrow({ where: { omsStatementId: 'stm-empty' } });
    expect([p.state, p.total.toString()]).toEqual(['MATCHED', '0']);
    const a = await feed('statement.approved', { statement_id: 'stm-empty', receipts: [], gap: '0.000', gap_explanation_code: null });
    expect(a.stopped).toBe('NOTHING');
    expect((await c().statementPosting.findUniqueOrThrow({ where: { omsStatementId: 'stm-empty' } })).state).toBe('APPROVED');
  });

  it('no customer-ish column exists on the statement tables', async () => {
    const cols = await c().$queryRaw<{ column_name: string }[]>`SELECT column_name FROM information_schema.columns WHERE table_name IN ('statement_posting','statement_order','statement_share','statement_receipt')`;
    expect(cols.map((x) => x.column_name).filter((n) => /phone|address|email|customer|buyer/i.test(n))).toEqual([]);
  });
});
