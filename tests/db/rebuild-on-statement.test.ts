import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createExpense, nodeCosts } from '@/core/expenses/expenses';
import { setStoreWarehouses } from '@/core/expenses/store-links';
import { defaultUnitId } from '@/core/items/items';
import { OMS } from '@/core/links/contract';
import { registerLinkHandlers } from '@/core/links/handlers';
import { processInbox, receive } from '@/core/links/inbox';
import { D } from '@/core/money/decimal';
import { setManualRate, todayOf } from '@/core/rates/rates';
import { setSetting } from '@/core/settings/settings';
import { createWallet } from '@/core/wallets/wallets';
import { hasDb, makeDb } from '../helpers/tempdb';

vi.stubEnv('ENCRYPTION_KEY', 'ab'.repeat(32));

/**
 * The example the owner is shown: a 100 expense of the country is split «by sales» between two stores. Both have no sales when it is typed, so it splits 50 / 50.
 * Then a statement books 27 of sales for store A. Today the shares stay 50 / 50 until the nightly rebuild; with the switch on they become 100 / 0 at once.
 */
describe.runIf(hasDb)('rebuilding the expense shares when a statement is booked (real Postgres)', () => {
  let h: NonNullable<Awaited<ReturnType<typeof makeDb>>>;
  let today = '', country = '', wallet = '', type = '';
  const c = () => h.client;
  const user = 'test-user';
  let seq = 0;
  const feed = async (type_: string, data: Record<string, unknown>) => {
    seq++;
    await receive(c(), 'RBS', [{ seq, type: type_, key: `rbs:${type_}:${seq}`, data }]);
    return processInbox(c(), 'RBS');
  };
  const store = async (id: string) => D((await nodeCosts(c(), today.slice(0, 7))).get(`STORE:${id}`)?.total ?? '0').toString();
  const statement = async (id: string, order: string) => {
    const r = await feed('statement.matched', { statement_id: id, store_id: 'rb-a', courier_code: 'C1', courier_name: 'شركة شحن تجريبية', currency: 'USD', total: '27.000', orders: [{ order_id: order, collected: '30.000', courier_fee: '3.000', lines: [{ order_item_id: `${order}a`, item_key: 'rb-item', variant_key: '', delivered_pieces: 1 }] }] });
    expect(r.stopped).toBe('NOTHING');
  };
  const expense = (amount: string) => createExpense(c(), { walletId: wallet, level: 'COUNTRY', countryId: country, method: 'BY_SALES', day: today, expenseTypeId: type, amount } as Parameters<typeof createExpense>[1], user);

  beforeAll(async () => {
    h = (await makeDb())!;
    registerLinkHandlers();
    today = await todayOf(c());
    country = (await c().country.create({ data: { code: 'XB', name: 'بلد', currencyCode: 'USD', minorUnit: 2, timezone: 'UTC' } })).id;
    const w = (await c().warehouse.create({ data: { countryId: country, name: 'مخزن' } })).id;
    await c().storeMirror.createMany({ data: ['rb-a', 'rb-b'].map((id) => ({ id, source: OMS, name: id, countryId: country, currencyCode: 'USD', status: 'ACTIVE', isSample: true })) });
    for (const id of ['rb-a', 'rb-b']) await setStoreWarehouses(c(), id, [w], user);
    await c().item.create({ data: { id: 'rb-item', sku: 'RB-ITEM', name: 'منتج', kind: 'PRODUCT', sourcing: 'READY', unitId: await defaultUnitId(c()) } });
    wallet = (await createWallet(c(), { name: 'محفظة', currencyCode: 'USD', kind: 'BANK', countryId: country, storeIds: [] }, user)).id;
    type = (await c().expenseType.create({ data: { name: 'مصروف بالمبيعات', group: 'عام', defaultLevel: 'COUNTRY', defaultSplit: 'BY_SALES' } })).id;
    await setManualRate(c(), { code: 'XAA', day: today, rate: '1', userId: user });
  }, 60_000);
  afterAll(async () => h?.drop());

  it('OFF (today): the shares stay as they were typed until the nightly rebuild', async () => {
    await expense('100');
    expect([await store('rb-a'), await store('rb-b')]).toEqual(['50', '50']);
    await statement('rbs-1', 'ro1');
    expect([await store('rb-a'), await store('rb-b')]).toEqual(['50', '50']);
  });

  it('ON: the month is rebuilt right after the statement, so the store that sold takes the share', async () => {
    await setSetting(c(), 'expenses.rebuildOnStatement', true, null);
    await statement('rbs-2', 'ro2');
    expect([await store('rb-a'), await store('rb-b')]).toEqual(['100', '0']);
  });
});
