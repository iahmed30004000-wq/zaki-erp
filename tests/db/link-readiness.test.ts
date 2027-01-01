import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { readiness } from '@/core/links/readiness';
import { setSetting } from '@/core/settings/settings';
import { hasDb, makeDb } from '../helpers/tempdb';

vi.stubEnv('ENCRYPTION_KEY', 'ab'.repeat(32));

/** «جاهزية الربط» wired to real rows: a country's stores, its warehouses, its products, its wallets and its clean days. */
describe.runIf(hasDb)('link readiness (real Postgres)', () => {
  let h: NonNullable<Awaited<ReturnType<typeof makeDb>>>;
  let mine = '', other = '', wh = '', whOff = '', whOther = '';
  const c = () => h.client;
  const now = new Date('2026-12-28T12:00:00Z');
  const daysAgo = (n: number) => new Date(now.getTime() - n * 86_400_000);
  const card = async () => (await readiness(c(), now)).find((x) => x.id === mine)!;
  const line = async (id: string) => (await card()).checks.find((k) => k.id === id)!;

  beforeAll(async () => {
    h = (await makeDb())!;
    await setSetting(c(), 'timezone', 'UTC', null);
    await setSetting(c(), 'links.goLiveCleanDays', 3, null);
    mine = (await c().country.create({ data: { code: 'XQ', name: 'بلد التجربة', currencyCode: 'USD', minorUnit: 2, timezone: 'UTC' } })).id;
    other = (await c().country.create({ data: { code: 'XZ', name: 'بلد تاني', currencyCode: 'USD', minorUnit: 2, timezone: 'UTC' } })).id;
    wh = (await c().warehouse.create({ data: { countryId: mine, name: 'مخزن شغّال' } })).id;
    whOff = (await c().warehouse.create({ data: { countryId: mine, name: 'مخزن مسكّر', isActive: false } })).id;
    whOther = (await c().warehouse.create({ data: { countryId: other, name: 'مخزن برّا' } })).id;
    await c().storeMirror.createMany({ data: [
      { id: 'rd-a', source: 'OMS', name: 'متجر أ', countryId: mine, currencyCode: 'USD', status: 'ACTIVE' },
      { id: 'rd-b', source: 'OMS', name: 'متجر ب', countryId: mine, currencyCode: 'USD', status: 'ACTIVE' },
      { id: 'rd-c', source: 'OMS', name: 'متجر ج', countryId: mine, currencyCode: 'USD', status: 'ACTIVE' },
      { id: 'rd-t', source: 'OMS', name: 'متجر تجربة', countryId: mine, currencyCode: 'USD', status: 'ACTIVE', isTest: true },
    ] });
    // a: an active warehouse of its own country · b: only a closed one · c: only one in another country
    await c().storeWarehouseLink.createMany({ data: [
      { storeId: 'rd-a', warehouseId: wh, priority: 1 },
      { storeId: 'rd-b', warehouseId: whOff, priority: 1 },
      { storeId: 'rd-c', warehouseId: whOther, priority: 1 },
    ] });
  }, 60_000);
  afterAll(async () => h?.drop());

  it('a store counts only with an active warehouse of its own country; a test store is left out', async () => {
    expect(await line('stores')).toMatchObject({ ok: false, line: '2 من 3 بلا مخزن: متجر ب، متجر ج.' });
  });

  it('no product list yet is not «nothing unlinked»; then products are counted by their store’s country', async () => {
    expect((await line('products')).ok).toBe(false);
    expect((await line('products')).line).toBe('قائمة المنتجات ما وصلت من نظام الطلبات لسا.');
    const products = [
      { id: 'rp-1', name: 'منتج 1', store_id: 'rd-a' },
      { id: 'rp-2', name: 'منتج 2', store_id: 'rd-b' },
      { id: 'rp-3', name: 'منتج 3', store_id: 'rd-elsewhere' },
    ];
    await c().registrySnapshot.upsert({ where: { source: 'OMS' }, create: { source: 'OMS', data: { products } as object }, update: { data: { products } as object } });
    expect((await line('products')).line).toBe('2 منتج بلا ربط — بدون ربط ما بينحجز من المخزن.');
  });

  it('wallets: a store without one is named', async () => {
    expect((await line('wallets')).line).toBe('ما في ولا محفظة لهالبلد.');
    await c().wallet.create({ data: { id: 'rd-w', name: 'محفظة الجاهزية', currencyCode: 'USD', kind: 'BANK', countryId: mine } });
    await c().walletStoreLink.createMany({ data: [{ walletId: 'rd-w', storeId: 'rd-a' }, { walletId: 'rd-w', storeId: 'rd-b' }] });
    expect(await line('wallets')).toMatchObject({ ok: false, line: '1 متجر بلا محفظة: متجر ج.' });
  });

  it('clean days: a closed difference no longer counts, an open one in this country ends the streak', async () => {
    expect((await line('recon')).line).toBe('نضيفة 0 من 3 يوم.');
    for (const n of [0, 1, 2]) await c().reconRun.create({ data: { at: daysAgo(n), status: 'CLEAN', checked: 5, diffs: 0 } });
    expect(await line('recon')).toMatchObject({ ok: true, line: 'نضيفة 3 يوم.' });
    const run = await c().reconRun.create({ data: { at: new Date(now.getTime() + 60_000), status: 'DIFFS', checked: 5, diffs: 1 } });
    const diff = await c().reconDiff.create({ data: { runId: run.id, warehouseId: wh, itemId: 'rd-item', field: 'onHand', erpValue: '2', omsValue: '1' } });
    expect((await line('recon')).line).toBe('نضيفة 0 من 3 يوم.');
    await c().reconDiff.update({ where: { id: diff.id }, data: { closedAt: now, closedNote: 'مقبول' } });
    expect((await line('recon')).ok).toBe(true);
  });

  it('once the order system sends its own comparison, its days count; our books join in when they hold the country’s goods', async () => {
    const snap = (await c().registrySnapshot.findUniqueOrThrow({ where: { source: 'OMS' } })).data as object;
    const send = (o: object) => c().registrySnapshot.update({ where: { source: 'OMS' }, data: { data: { ...snap, stock_watch: [{ country_id: mine, mode: 'SHADOW', checked_at: now.toISOString(), clean_since: daysAgo(3).toISOString(), differences: 0, problems: 0, ...o }] } as object } });
    // every row here differs while nothing is counted in our books: that is not the country's fault
    const run = await c().reconRun.create({ data: { at: new Date(now.getTime() + 120_000), status: 'DIFFS', checked: 5, diffs: 1 } });
    await c().reconDiff.create({ data: { runId: run.id, warehouseId: wh, itemId: 'rd-item', field: 'onHand', erpValue: '0', omsValue: '9' } });
    await send({});
    expect(await line('recon')).toMatchObject({ ok: true, line: 'صفر فروقات من 3 يوم.' });
    await send({ mode: 'OFF', checked_at: null, clean_since: null, differences: null, problems: null });
    expect((await line('recon')).ok).toBe(false);
    await send({});
    await c().batch.create({ data: { number: 'RD-1', kind: 'OPENING', itemId: 'rd-item', warehouseId: wh, receivedAt: now, fifoAt: now, qtyIn: '9', qtyOnHand: '9', valueBase: '0', costPending: true } });
    // parcels that left before the link differ in «المشحون» until they are closed: not counted
    await c().reconDiff.create({ data: { runId: run.id, warehouseId: wh, itemId: 'rd-item', field: 'shipped', erpValue: '0', omsValue: '4' } });
    expect(await line('recon')).toMatchObject({ ok: false, line: 'نظام الطلبات بلا فروقات، بس في 1 فرق مفتوح بـ«الموجود» بين دفاترنا وعدّاده.' });
    await c().reconDiff.updateMany({ where: { runId: run.id, field: 'onHand' }, data: { closedAt: now, closedNote: 'مقبول' } });
    expect((await line('recon')).ok).toBe(true);
  });

  it('the owner’s word is never ticked, so the card is not «ready» while anything is red', async () => {
    const k = await card();
    expect(k.checks.find((x) => x.id === 'owner')!.ok).toBe(false);
    expect(k.ready).toBe(false);
  });
});
