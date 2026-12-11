import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { adsAnalysis } from '@/core/analytics/ads';
import { assemblyUse, stockAging } from '@/core/analytics/aging';
import { expensesAnalysis } from '@/core/analytics/expenses';
import { productProfit } from '@/core/analytics/product-profit';
import { parseLevel, resolveScope } from '@/core/analytics/scope';
import { wasteAnalysis } from '@/core/analytics/waste';
import { createExpense } from '@/core/expenses/expenses';
import { setStoreWarehouses } from '@/core/expenses/store-links';
import { defaultUnitId } from '@/core/items/items';
import { registerLinkHandlers } from '@/core/links/handlers';
import { processInbox, receive } from '@/core/links/inbox';
import { D } from '@/core/money/decimal';
import { setSetting } from '@/core/settings/settings';
import { setManualRate, todayOf } from '@/core/rates/rates';
import { receiveBatch } from '@/core/stock/receive';
import { createWallet } from '@/core/wallets/wallets';
import { hasDb, makeDb } from '../helpers/tempdb';

vi.stubEnv('ENCRYPTION_KEY', 'ab'.repeat(32));

describe.runIf(hasDb)('analytics at every level, one assertion per formula (real Postgres)', () => {
  let h: NonNullable<Awaited<ReturnType<typeof makeDb>>>;
  let today = '', month = '';
  let ctryA = '', ctryB = '', wA = '', wB = '', usd = '', goods = '', rent = '', adsType = '';
  const c = () => h.client;
  const user = 'test-user';
  const period = () => ({ from: `${month}-01`, to: today });
  const scopeOf = (kind?: string, id?: string) => resolveScope(c(), parseLevel(kind, id));
  let seq = 0;
  const feed = async (type: string, data: Record<string, unknown>) => {
    seq++;
    await receive(c(), 'ANA', [{ seq, type, key: `ana:${type}:${seq}`, data }]);
    expect((await processInbox(c(), 'ANA')).stopped).toBe('NOTHING');
  };
  const ev = (order: string, store: string, wh: string, item: string, qty: number) => ({
    order_id: `ord-${order}`, order_number: order, store_id: store, order_item_id: `oi-${order}`, warehouse_id: wh, item_key: item, variant_key: '', qty, counter_seq: seq + 1,
  });
  const statement = (id: string, store: string, order: string, item: string, pieces: number, collected: string, fee: string, net: string) =>
    feed('statement.matched', { statement_id: id, store_id: store, courier_code: 'C1', courier_name: 'شركة شحن', currency: 'USD', total: net, orders: [{ order_id: `ord-${order}`, collected, courier_fee: fee, lines: [{ order_item_id: `oi-${order}`, item_key: item, variant_key: '', delivered_pieces: pieces }] }] });

  beforeAll(async () => {
    h = (await makeDb())!;
    registerLinkHandlers();
    today = await todayOf(c());
    month = today.slice(0, 7);
    ctryA = (await c().country.create({ data: { code: 'XU', name: 'بلد التحليل أ', currencyCode: 'USD', minorUnit: 2, timezone: 'UTC' } })).id;
    ctryB = (await c().country.create({ data: { code: 'XV', name: 'بلد التحليل ب', currencyCode: 'USD', minorUnit: 2, timezone: 'UTC' } })).id;
    wA = (await c().warehouse.create({ data: { id: 'wh-an-a', countryId: ctryA, name: 'مخزن التحليل أ' } })).id;
    wB = (await c().warehouse.create({ data: { id: 'wh-an-b', countryId: ctryB, name: 'مخزن التحليل ب' } })).id;
    await c().storeMirror.createMany({
      data: [
        { id: 'store-an-a', source: 'OMS', name: 'متجر التحليل أ', countryId: ctryA, currencyCode: 'USD', status: 'ACTIVE' },
        { id: 'store-an-b', source: 'OMS', name: 'متجر التحليل ب', countryId: ctryB, currencyCode: 'USD', status: 'ACTIVE' },
      ],
    });
    await setStoreWarehouses(c(), 'store-an-a', [wA], user);
    await setStoreWarehouses(c(), 'store-an-b', [wB], user);
    const unitId = await defaultUnitId(c());
    for (const [id, name] of [['item-an-1', 'منتج التحليل ١'], ['item-an-2', 'منتج التحليل ٢']] as const) await c().item.create({ data: { id, sku: id.toUpperCase(), name, kind: 'PRODUCT', sourcing: 'READY', unitId } });
    await c().productLink.create({ data: { itemId: 'item-an-1', omsProductId: 'p1', omsStoreId: 'store-an-a', linkedBy: 'MANUAL' } });
    await c().productLink.create({ data: { itemId: 'item-an-2', omsProductId: 'p2', omsStoreId: 'store-an-b', linkedBy: 'MANUAL' } });
    usd = (await createWallet(c(), { name: 'بنك التحليل', currencyCode: 'USD', kind: 'BANK', countryId: ctryA, storeIds: [] }, user)).id;
    goods = (await c().costType.create({ data: { name: 'بضاعة', sortOrder: 90 } })).id;
    rent = (await c().expenseType.create({ data: { name: 'إيجار', group: 'ثابتة', defaultLevel: 'GENERAL', defaultSplit: 'EQUAL' } })).id;
    adsType = (await c().expenseType.findUniqueOrThrow({ where: { name: 'صرف إعلانات' } })).id; // seeded with the ads step
    await setManualRate(c(), { code: 'XAA', day: today, rate: '1', userId: user });

    // goods: 20 pieces at 1.000 in A, 10 at 2.000 in B
    const buy = (item: string, wh: string, qty: string, amount: string) => receiveBatch(c(), { itemId: item, warehouseId: wh, day: today, qty, costLines: [{ costTypeId: goods, amount, walletId: usd }], proofNote: 'فاتورة ورقية' }, user);
    await buy('item-an-1', wA, '20', '20');
    await buy('item-an-2', wB, '10', '20');
    // store A: 4 delivered, statement net 12 (collected 14, fee 2) · store B: 2 delivered, statement net 10 (collected 11, fee 1)
    await feed('stock.shipped', ev('A1', 'store-an-a', wA, 'item-an-1', 4));
    await feed('stock.delivered', ev('A1', 'store-an-a', wA, 'item-an-1', 4));
    await statement('stm-an-1', 'store-an-a', 'A1', 'item-an-1', 4, '14.000', '2.000', '12.000');
    await feed('stock.shipped', ev('B1', 'store-an-b', wB, 'item-an-2', 2));
    await feed('stock.delivered', ev('B1', 'store-an-b', wB, 'item-an-2', 2));
    await statement('stm-an-2', 'store-an-b', 'B1', 'item-an-2', 2, '11.000', '1.000', '10.000');
    // expenses: an ad of 3 on item 1 (store A), and a general rent of 10 split over the two countries
    await createExpense(c(), { expenseTypeId: adsType, amount: '3', walletId: usd, level: 'STORE', storeId: 'store-an-a', itemId: 'item-an-1', method: 'EQUAL', day: today, source: 'ADS', sourceRef: 'ad-day-1' }, user);
    await createExpense(c(), { expenseTypeId: rent, amount: '10', walletId: usd, level: 'GENERAL', method: 'EQUAL', day: today }, user);
  }, 90_000);
  afterAll(async () => h?.drop());

  it('profit of a product = its share of the statements − the cost of what was delivered − its ads − its share of the other expenses', async () => {
    const all = await productProfit(c(), period(), await scopeOf());
    const one = all.rows.find((r) => r.itemId === 'item-an-1')!;
    expect([one.income, one.cost, one.ads]).toEqual(['12.000', '4.000', '3.000']);
    expect(one.expenses).toBe('5.000'); // half of the rent reached country A and its only product
    expect(one.profit).toBe('0.000'); // 12 − 4 − 3 − 5
    expect(one.margin).toBe('0'); // 0 ÷ 12
    const two = all.rows.find((r) => r.itemId === 'item-an-2')!;
    expect([two.income, two.cost, two.ads, two.expenses, two.profit]).toEqual(['10.000', '4.000', '0.000', '5.000', '1.000']);
    expect(two.margin).toBe('10'); // 1 ÷ 10
    for (const r of all.rows) expect(D(r.income).minus(r.cost).minus(r.ads).minus(r.expenses).toFixed(3)).toBe(r.profit);
    expect(all.rows.map((r) => r.itemId)).toEqual(['item-an-2', 'item-an-1']); // the better first
  });

  it('a level changes the set of rows, never the formula: the same product has the same figures at الكل, بلد, متجر and مخزن', async () => {
    const at = async (kind?: string, id?: string) => (await productProfit(c(), period(), await scopeOf(kind, id))).rows;
    const base = (await at()).find((r) => r.itemId === 'item-an-1')!;
    for (const [kind, id] of [['COUNTRY', ctryA], ['STORE', 'store-an-a'], ['WAREHOUSE', wA]] as const) {
      const rows = await at(kind, id);
      expect(rows.map((r) => r.itemId)).toEqual(['item-an-1']); // the other country's product is not in the set
      expect(rows[0]).toEqual(base);
    }
    expect((await at('STORE', 'store-an-b')).map((r) => r.itemId)).toEqual(['item-an-2']);
  });

  it('a product on fewer orders than the minimum carries «عيّنة صغيرة»; the minimum is a setting', async () => {
    const one = (await productProfit(c(), period(), await scopeOf())).rows.find((r) => r.itemId === 'item-an-1')!;
    expect([one.confirmedOrders, one.smallSample]).toEqual([1, true]);
    await setSetting(c(), 'analytics.minSample', 1, null);
    expect((await productProfit(c(), period(), await scopeOf())).rows.find((r) => r.itemId === 'item-an-1')!.smallSample).toBe(false);
    await setSetting(c(), 'analytics.minSample', 30, null);
  });

  it('ads: cost of a confirmed order = approved spend ÷ confirmed orders; the same ÷ delivered; pending spend is in no figure', async () => {
    await c().adSpendDay.create({ data: { day: new Date(`${today}T00:00:00Z`), campaignRef: 'camp-pending', adAccountRef: 'a', storeId: 'store-an-a', itemId: 'item-an-1', currencyCode: 'USD', amount: '99', source: 'OMS', status: 'PENDING' } });
    const a = await adsAnalysis(c(), period(), await scopeOf());
    expect(a.rows).toHaveLength(1);
    expect(a.rows[0]).toMatchObject({ itemId: 'item-an-1', spend: '3.000', confirmedOrders: 1, deliveredOrders: 1, perConfirmed: '3.000', perDelivered: '3.000', smallSample: true });
    expect(a.total).toBe('3.000');
    expect((await adsAnalysis(c(), period(), await scopeOf('COUNTRY', ctryB))).rows).toEqual([]);
  });

  it('storage time: the value of each age bucket; a batch moved keeps its age; the buckets are the owner’s', async () => {
    const aged = await c().batch.findFirstOrThrow({ where: { itemId: 'item-an-1' } });
    await c().$executeRawUnsafe('ALTER TABLE batch DISABLE TRIGGER USER'); // a batch's age is never edited by the app; the test ages it by hand, from the business day (not from the database clock: they differ for a few hours each evening)
    await c().$executeRawUnsafe(`UPDATE batch SET "fifoAt" = '${today}T12:00:00Z'::timestamptz - interval '40 days' WHERE id = '${aged.id}'`);
    await c().$executeRawUnsafe('ALTER TABLE batch ENABLE TRIGGER USER');
    const r = await stockAging(c(), today, await scopeOf());
    const by = Object.fromEntries(r.buckets.map((b) => [b.label, b.value]));
    expect(by['31 – 60 يوم']).toBe('16.000'); // 16 pieces left at 1.000
    expect(by['لحد 30 يوم']).toBe('16.000'); // item 2: 8 pieces left at 2.000
    expect(r.total).toBe('32.000');
    expect(r.stale[0]).toMatchObject({ item: 'منتج التحليل ١', ageDays: 40, value: '16.000' });
    expect(r.valuation.find((v) => v.name === 'منتج التحليل ١')).toMatchObject({ qty: '16.000', value: '16.000', unitCost: '1.000' });
    expect((await stockAging(c(), today, await scopeOf('COUNTRY', ctryB))).total).toBe('16.000');
    await setSetting(c(), 'analytics.agingBuckets', '45', null);
    expect((await stockAging(c(), today, await scopeOf())).buckets.map((b) => b.label)).toEqual(['لحد 45 يوم', 'أكتر من 45 يوم']);
    await setSetting(c(), 'analytics.agingBuckets', '30,60,90', null);
  });

  it('assembly use: what the orders pulled in the period and what each order cost', async () => {
    const u = await assemblyUse(c(), period(), await scopeOf());
    expect(u).toEqual({ consumption: [], orders: [] }); // none opened in this book
  });

  it('waste: Σ approved «خسارة» by reason and warehouse; compensated shown on its own; pending and other outcomes are not loss', async () => {
    const r1 = (await c().damageReason.create({ data: { name: 'كسر', defaultOutcome: 'LOSS' } })).id;
    const r2 = (await c().damageReason.create({ data: { name: 'ضياع بالشحن', defaultOutcome: 'COMPENSATED' } })).id;
    const mk = (n: string, reasonId: string, wh: string, outcome: string | null, value: string, status = 'APPROVED') =>
      c().damageOrder.create({ data: { number: n, targetKind: 'MATERIAL', warehouseId: wh, itemId: 'item-an-1', qty: '1', valueBase: value, reasonId, outcome, status, requestedById: 'x', decidedAt: new Date() } });
    await mk('DMG-1', r1, wA, 'LOSS', '4');
    await mk('DMG-2', r1, wB, 'LOSS', '6');
    await mk('DMG-3', r2, wA, 'COMPENSATED', '5');
    await mk('DMG-4', r1, wA, 'LOSS', '100', 'PENDING');
    const w = await wasteAnalysis(c(), period(), await scopeOf());
    expect(w.total).toEqual({ loss: '10.000', compensated: '5.000', other: '0.000', count: 3 });
    expect(w.byReason.map((r) => [r.name, r.loss, r.compensated])).toEqual([['كسر', '10.000', '0.000'], ['ضياع بالشحن', '0.000', '5.000']]);
    expect(w.byWarehouse.map((r) => [r.name, r.loss])).toEqual([['مخزن التحليل ب', '6.000'], ['مخزن التحليل أ', '4.000']]);
    expect((await wasteAnalysis(c(), period(), await scopeOf('WAREHOUSE', wA))).total.loss).toBe('4.000');
  });

  it('expenses by type and level: each expense once at الكل; with a level chosen, what reached that level', async () => {
    const all = await expensesAnalysis(c(), period(), await scopeOf());
    expect(all.total).toBe('13.000');
    expect(all.byType.map((t) => [t.name, t.amount, t.share])).toEqual([['إيجار', '10.000', '76.9'], ['صرف إعلانات', '3.000', '23.1']]);
    expect(all.byLevel.map((l) => [l.label, l.amount])).toEqual([['عام', '10.000'], ['متجر', '3.000']]);
    const a = await expensesAnalysis(c(), period(), await scopeOf('COUNTRY', ctryA));
    expect(a.byType.map((t) => [t.name, t.amount])).toEqual([['إيجار', '5.000'], ['صرف إعلانات', '3.000']]);
    const b = await expensesAnalysis(c(), period(), await scopeOf('STORE', 'store-an-b'));
    expect(b.byType.map((t) => [t.name, t.amount])).toEqual([['إيجار', '5.000']]);
  });

  it('an empty period says nothing instead of inventing numbers', async () => {
    const far = { from: '2001-01-01', to: '2001-01-31' };
    expect((await productProfit(c(), far, await scopeOf())).rows).toEqual([]);
    expect((await adsAnalysis(c(), far, await scopeOf())).rows).toEqual([]);
    expect((await wasteAnalysis(c(), far, await scopeOf())).total.count).toBe(0);
    expect((await expensesAnalysis(c(), far, await scopeOf())).byType).toEqual([]);
  });
});
