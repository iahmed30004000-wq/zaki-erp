import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createTopUp } from '@/core/ads/topup';
import { D } from '@/core/money/decimal';
import { setManualRate } from '@/core/rates/rates';
import { rateWaiting } from '@/core/stock/rating-pass';
import { createWallet } from '@/core/wallets/wallets';
import { hasDb, makeDb } from '../helpers/tempdb';

vi.stubEnv('ENCRYPTION_KEY', 'ab'.repeat(32));

/** Fix: an ad top-up whose commission is paid from a wallet with no rate saves; its share of the spend rows appears when the rate is typed. */
describe.runIf(hasDb)('an ad top-up with a commission from a wallet with no rate (real Postgres)', () => {
  let h: NonNullable<Awaited<ReturnType<typeof makeDb>>>;
  const c = () => h.client;
  const user = 'test-user';
  const day = '2020-04-01';
  let syp = '', ad = '';

  beforeAll(async () => {
    h = (await makeDb())!;
    const country = (await c().country.create({ data: { code: 'XK', name: 'بلد العمولة', currencyCode: 'USD', minorUnit: 2, timezone: 'UTC' } })).id;
    syp = (await createWallet(c(), { name: 'ليرة العمولة', currencyCode: 'SYP', kind: 'BANK', countryId: country, storeIds: [] }, user)).id;
    ad = (await createWallet(c(), { name: 'حساب إعلانات', currencyCode: 'SYP', kind: 'AD_ACCOUNT', countryId: country, storeIds: [] }, user)).id;
    await c().adSpendDay.create({ data: { day: new Date(`${day}T00:00:00Z`), campaignRef: 'c1', storeId: null, itemId: null, currencyCode: 'SYP', amount: '10000', source: 'MANUAL', status: 'APPROVED', walletId: ad } });
  }, 60_000);
  afterAll(async () => h?.drop());

  it('saves with no rate and no share yet; the rate gives the shares, adding up to the commission in base', async () => {
    await createTopUp(c(), { fromWalletId: syp, adWalletId: ad, amount: '100000', commission: '2000', day }, user);
    expect(await c().adCommissionShare.count({ where: { adWalletId: ad } })).toBe(0);
    await setManualRate(c(), { day, code: 'SYP', rate: '0.0001', userId: user });
    await rateWaiting(c(), { code: 'SYP', day });
    const shares = await c().adCommissionShare.findMany({ where: { adWalletId: ad } });
    expect(shares).toHaveLength(1);
    expect(D(shares[0]!.amountBase.toString()).toString()).toBe('0.2'); // 2000 SYP × 0.0001
  });
});
