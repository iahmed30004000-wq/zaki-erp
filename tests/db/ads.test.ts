import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createFakeOms } from '../../tools/fake-oms/oms';
import { addManualSpend, approveSpend, linkAccount, linkCampaign, rejectSpend } from '@/core/ads/approve';
import { pullAdSpend } from '@/core/ads/pull';
import { adRows } from '@/core/ads/view';
import { createTopUp } from '@/core/ads/topup';
import { spreadCommission } from '@/core/ads/spread-commission';
import { defaultUnitId } from '@/core/items/items';
import { OMS } from '@/core/links/contract';
import { registerLinkHandlers } from '@/core/links/handlers';
import { processInbox, receive } from '@/core/links/inbox';
import { pullRegistry } from '@/core/links/pull';
import { saveLink } from '@/core/links/state';
import { ledgerIsBalanced } from '@/core/ledger/balance';
import { D } from '@/core/money/decimal';
import { setManualRate, todayOf } from '@/core/rates/rates';
import { createWallet } from '@/core/wallets/wallets';
import { pullAdsOncePerDay, _resetForTests } from '@/jobs/pull-ad-spend';
import { hasDb, makeDb } from '../helpers/tempdb';

vi.stubEnv('ENCRYPTION_KEY', 'ab'.repeat(32));

const KEY = 'test-fake-oms-key-ABCD1234';
const URL_ = 'http://127.0.0.1:4010';
const fake = createFakeOms({ key: KEY });
vi.stubGlobal('fetch', fake.fetch);

describe.runIf(hasDb)('ads: top-ups, spend, approval (real Postgres, stand-in order system)', () => {
  let h: NonNullable<Awaited<ReturnType<typeof makeDb>>>;
  let today = '';
  let bank = '', adA = '', adB = '', country = '';
  const c = () => h.client;
  const user = 'test-user';
  const walletBal = async (id: string) => D((await c().journalLine.aggregate({ where: { account: 'WALLET', walletId: id }, _sum: { amount: true } }))._sum.amount ?? '0').toString();
  const day = (back: number) => new Date(Date.now() - back * 86_400_000).toISOString().slice(0, 10);
  const spend = (ref: string, amount: string, over: Record<string, unknown> = {}) =>
    c().adSpendDay.create({ data: { day: new Date(`${day(1)}T00:00:00Z`), campaignRef: ref, adAccountRef: 'acct-x', storeId: 'store-a1', itemId: 'item-1', currencyCode: 'USD', amount, source: 'OMS', ...over } });

  beforeAll(async () => {
    h = (await makeDb())!;
    registerLinkHandlers();
    today = await todayOf(c());
    country = (await c().country.create({ data: { code: 'XD', name: 'بلد الإعلانات', currencyCode: 'USD', minorUnit: 2, timezone: 'UTC' } })).id;
    const country2 = (await c().country.create({ data: { code: 'XE', name: 'بلد ثاني', currencyCode: 'USD', minorUnit: 2, timezone: 'UTC' } })).id;
    const unitId = await defaultUnitId(c());
    await c().item.create({ data: { id: 'item-1', sku: 'AD-1', name: 'منتج أ', kind: 'PRODUCT', sourcing: 'READY', unitId } });
    await c().item.create({ data: { id: 'item-2', sku: 'AD-2', name: 'منتج ب', kind: 'PRODUCT', sourcing: 'READY', unitId } });
    await c().item.create({ data: { id: 'item-t', sku: 'AD-T', name: 'منتج تجريبي', kind: 'PRODUCT', sourcing: 'READY', unitId, isTest: true } });
    await c().storeMirror.createMany({
      data: [
        { id: 'store-a1', source: OMS, name: 'متجر أ', countryId: country, currencyCode: 'USD', status: 'ACTIVE' },
        { id: 'store-a2', source: OMS, name: 'متجر ب', countryId: country2, currencyCode: 'USD', status: 'ACTIVE' },
      ],
    });
    bank = (await createWallet(c(), { name: 'بنك الإعلانات', currencyCode: 'USD', kind: 'BANK', countryId: country, storeIds: [] }, user)).id;
    adA = (await createWallet(c(), { name: 'حساب إعلانات أ', currencyCode: 'USD', kind: 'AD_ACCOUNT', countryId: country, storeIds: [] }, user)).id;
    adB = (await createWallet(c(), { name: 'حساب إعلانات ب', currencyCode: 'XAA', kind: 'AD_ACCOUNT', countryId: country, storeIds: [] }, user)).id;
    await setManualRate(c(), { code: 'XAA', day: today, rate: '1', userId: user });
    await setManualRate(c(), { code: 'XAA', day: day(1), rate: '1', userId: user });
  }, 60_000);
  afterAll(async () => h?.drop());

  it('a top-up of 100 with a commission of 3: the bank −103, the ad account +100, an expense of 3 under the ad commission type', async () => {
    await createTopUp(c(), { fromWalletId: bank, adWalletId: adA, amount: '100', commission: '3', day: day(1) }, user);
    expect(await walletBal(bank)).toBe('-103');
    expect(await walletBal(adA)).toBe('100');
    const type = await c().expenseType.findUniqueOrThrow({ where: { name: 'عمولة شحن الحسابات الإعلانية' } });
    const lines = await c().journalLine.findMany({ where: { account: 'EXPENSE', expenseTypeId: type.id } });
    expect(lines.map((l) => l.amount.toString())).toEqual(['3']);
    const up = await c().adTopUp.findFirstOrThrow();
    expect([up.amount.toString(), up.commission.toString(), up.adWalletId]).toEqual(['100', '3', adA]);
    // only a real wallet pays, only an ad account receives
    await expect(createTopUp(c(), { fromWalletId: adA, adWalletId: adA, amount: '1', day: today }, user)).rejects.toThrow();
    await expect(createTopUp(c(), { fromWalletId: bank, adWalletId: bank, amount: '1', day: today }, user)).rejects.toThrow('حساب إعلانات');
    expect((await ledgerIsBalanced(c())).ok).toBe(true);
  });

  it('a PENDING row is in no total; approving posts one expense per product, store and country from the ad wallet', async () => {
    const a = await spend('camp-a', '20.000');
    const b = await spend('camp-b', '30.000', { itemId: 'item-2', storeId: 'store-a2', adAccountRef: 'acct-x' });
    const expensesBefore = await c().expense.count();
    expect(await walletBal(adA)).toBe('100'); // nothing moved yet
    await linkAccount(c(), 'acct-x', adA, user);
    const r = await approveSpend(c(), [a.id, b.id], user);
    expect(r).toEqual({ approved: 2, skipped: [] });
    expect(await c().expense.count()).toBe(expensesBefore + 2);
    expect(await walletBal(adA)).toBe('50');
    const exps = await c().expense.findMany({ where: { source: 'ADS' }, orderBy: { amount: 'asc' } });
    expect(exps.map((e) => [e.storeId, e.itemId, e.countryId, e.level])).toEqual([['store-a1', 'item-1', country, 'STORE'], ['store-a2', 'item-2', expect.any(String), 'STORE']]);
    expect(exps[0]!.countryId).not.toBe(exps[1]!.countryId); // one ad account, campaigns of two countries → two country tags
    // approving again changes nothing
    expect(await approveSpend(c(), [a.id], user)).toEqual({ approved: 0, skipped: [{ id: a.id, reason: 'القرار انتخذ من قبل' }] });
    expect(await walletBal(adA)).toBe('50');
  });

  it('the commission is spread over the account’s approved spend of the month by amount, and sums exactly to 3', async () => {
    // The month of the spend and the top-up (yesterday), not of today: on the 1st of a month they differ.
    await spreadCommission(c(), day(1).slice(0, 7), adA);
    const shares = await c().adCommissionShare.findMany({ where: { adWalletId: adA, month: day(1).slice(0, 7) } });
    expect(shares).toHaveLength(2);
    expect(shares.reduce((a, s) => a.plus(D(s.amountBase)), D('0')).toString()).toBe('3');
    const byItem = Object.fromEntries(shares.map((s) => [s.itemId, s.amountBase.toString()]));
    expect(byItem).toEqual({ 'item-1': '1.2', 'item-2': '1.8' }); // 20 : 30 of 3
    expect(new Set(shares.map((s) => s.countryId)).size).toBe(2);
  });

  it('a rejected day needs a reason, stays on the list marked, and counts nowhere', async () => {
    const r = await spend('camp-r', '9.000');
    await expect(rejectSpend(c(), r.id, '  ', user)).rejects.toThrow('اكتب سبب الرفض');
    await rejectSpend(c(), r.id, 'حملة اختبار ما لازم تنحسب', user);
    const row = await c().adSpendDay.findUniqueOrThrow({ where: { id: r.id } });
    expect([row.status, row.rejectReason]).toEqual(['REJECTED', 'حملة اختبار ما لازم تنحسب']);
    expect(await walletBal(adA)).toBe('50');
    expect((await adRows(c(), 'REJECTED')).map((x) => x.id)).toContain(r.id);
  });

  it('a campaign with no product cannot be approved until the owner picks one; it is remembered for the next day', async () => {
    const x = await spend('camp-n', '4.000', { itemId: null, omsProductId: null });
    const r = await approveSpend(c(), [x.id], user);
    expect(r.approved).toBe(0);
    expect(r.skipped[0]!.reason).toBe('بدّها ربط بمنتج');
    expect((await adRows(c(), 'PENDING')).find((p) => p.id === x.id)?.needs).toBe('PRODUCT');
    await linkCampaign(c(), 'camp-n', 'item-1', user);
    expect((await approveSpend(c(), [x.id], user)).approved).toBe(1);
    // tomorrow's day of the same campaign arrives already tied
    const { upsertSpend } = await import('@/core/ads/pull');
    await c().$transaction((tx) => upsertSpend(tx, { day: today, campaignRef: 'camp-n', adAccountRef: 'acct-x', storeId: 'store-a1', omsProductId: null, currencyCode: 'USD', amount: D('1'), source: 'OMS' }));
    expect((await c().adSpendDay.findFirstOrThrow({ where: { campaignRef: 'camp-n', status: 'PENDING' } })).itemId).toBe('item-1');
  });

  it('a test product’s spend is an expense of the test type and creates no stock', async () => {
    const moves = await c().stockMove.count();
    const batches = await c().batch.count();
    const t = await spend('camp-t', '2.000', { itemId: 'item-t' });
    expect((await approveSpend(c(), [t.id], user)).approved).toBe(1);
    const e = await c().expense.findFirstOrThrow({ where: { source: 'ADS', sourceRef: t.id } });
    expect((await c().expenseType.findUniqueOrThrow({ where: { id: e.expenseTypeId } })).name).toBe('إعلانات منتجات تجريبية');
    expect([await c().stockMove.count(), await c().batch.count()]).toEqual([moves, batches]);
  });

  it('a day in another currency than the ad wallet, or with no ad account, waits and says why', async () => {
    const x = await spend('camp-c', '3.000', { currencyCode: 'XAA', adAccountRef: 'acct-x' });
    const y = await spend('camp-d', '3.000', { adAccountRef: 'acct-unknown' });
    const r = await approveSpend(c(), [x.id, y.id], user);
    expect(r.skipped.map((s) => s.reason).sort()).toEqual(['الصرف بعملة XAA وحساب الإعلانات بـUSD', 'بدّها ربط بحساب إعلانات'].sort());
    expect((await adRows(c(), 'PENDING')).find((p) => p.id === y.id)?.needs).toBe('ACCOUNT');
    await c().adSpendDay.deleteMany({ where: { id: { in: [x.id, y.id] } } });
  });

  it('a hand-typed day waits for approval like a pulled one', async () => {
    const m = await addManualSpend(c(), { day: day(1), storeId: 'store-a1', itemId: 'item-1', amount: '6.000', adWalletId: adA, note: 'صرف خارج النظام' }, user);
    expect(m.status).toBe('PENDING');
    const before = await walletBal(adA);
    expect((await approveSpend(c(), [m.id], user)).approved).toBe(1);
    expect(D(before).minus(D(await walletBal(adA))).toString()).toBe('6');
  });

  it('the stand-in’s yesterday: pulled twice it is the same rows; the campaign with no product asks; «اعتمد الكل» books the rest', async () => {
    await c().wallet.findUniqueOrThrow({ where: { id: adB } });
    await saveLink(c(), OMS, { url: URL_, key: KEY, signing: 'test-fake-oms-signing-WXYZ9876', enabled: true }, null);
    await c().systemLink.update({ where: { code: OMS }, data: { standIn: true } });
    await c().productLink.create({ data: { itemId: 'item-2', omsProductId: 'prod-1', omsStoreId: 'store-a1', linkedBy: 'MANUAL' } });
    await pullRegistry(c(), { fetcher: fake.fetch });
    const first = await pullAdSpend(c(), { fetcher: fake.fetch });
    expect(first).toMatchObject({ status: 'OK', created: 2, updated: 0, days: 1 });
    expect(await pullAdSpend(c(), { fetcher: fake.fetch })).toMatchObject({ status: 'OK', created: 0, updated: 0 });
    const rows = await c().adSpendDay.findMany({ where: { source: 'OMS', campaignRef: { in: ['camp-1', 'camp-2'] } }, orderBy: { campaignRef: 'asc' } });
    expect(rows.map((r) => [r.campaignRef, r.amount.toString(), r.itemId, r.status])).toEqual([['camp-1', '6', 'item-2', 'PENDING'], ['camp-2', '2', null, 'PENDING']]);
    await linkAccount(c(), 'acct-1', adB, user);
    const all = await c().adSpendDay.findMany({ where: { status: 'PENDING', campaignRef: { in: ['camp-1', 'camp-2'] } } });
    const r = await approveSpend(c(), all.map((x) => x.id), user);
    expect(r.approved).toBe(1);
    expect(r.skipped.map((s) => s.reason)).toEqual(['بدّها ربط بمنتج']);
    expect(await walletBal(adB)).toBe('-6');
    expect((await ledgerIsBalanced(c())).ok).toBe(true);
    // an approved day is never touched by a later pull
    expect(await pullAdSpend(c(), { fetcher: fake.fetch })).toMatchObject({ status: 'OK', created: 0, updated: 0 });
  });

  it('the daily job runs at its time of day, once', async () => {
    _resetForTests();
    const early = new Date(Date.UTC(2026, 11, 10, 3, 0)); // before 07:00 in the owner's zone
    expect(await pullAdsOncePerDay(c(), early)).toBe(false);
    const late = new Date(Date.UTC(2026, 11, 10, 20, 0));
    expect(await pullAdsOncePerDay(c(), late)).toBe(true);
    expect(await pullAdsOncePerDay(c(), late)).toBe(false);
  });

  it('a hand-written spend of the order system’s bench arrives as a pending day', async () => {
    await receive(c(), 'ADS', [{ seq: 1, type: 'ads.manual_spend', key: 'ads:1', data: { entry_id: 'man-1', store_id: 'store-a1', product_id: 'prod-1', day: day(1), amount: '5.000', currency: 'USD' } }]);
    await processInbox(c(), 'ADS');
    const row = await c().adSpendDay.findFirstOrThrow({ where: { source: 'OMS_MANUAL', campaignRef: 'manual:man-1' } });
    expect([row.status, row.itemId, row.amount.toString()]).toEqual(['PENDING', 'item-2', '5']);
  });
});
