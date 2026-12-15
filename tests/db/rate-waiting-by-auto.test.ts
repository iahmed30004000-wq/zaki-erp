import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createItem } from '@/core/items/items';
import { dayToDate, setManualRate, todayOf } from '@/core/rates/rates';
import { setSetting } from '@/core/settings/settings';
import { rateWaiting } from '@/core/stock/rating-pass';
import { receiveBatch } from '@/core/stock/receive';
import { createWallet } from '@/core/wallets/wallets';
import { hasDb, makeDb } from '../helpers/tempdb';

vi.stubEnv('ENCRYPTION_KEY', 'ab'.repeat(32));

/** The switch «سعّر المنتظر بالسعر التلقائي»: on (the way it always was) a fetched rate rates what waits; off, only a rate the owner typed does. */
describe.runIf(hasDb)('waiting movements and the fetched rate (real Postgres)', () => {
  let h: NonNullable<Awaited<ReturnType<typeof makeDb>>>;
  let today = '', wh = '', syp = '', goods = '';
  const c = () => h.client;
  const user = 'test-user';
  const receive = async (name: string) => {
    const item = (await createItem(c(), { name, kind: 'MATERIAL' }, user)).id;
    return receiveBatch(c(), { itemId: item, warehouseId: wh, day: today, qty: '10', costLines: [{ costTypeId: goods, amount: '5000', walletId: syp }], proofNote: 'بدون صورة — الفاتورة ورقية' }, user);
  };
  const waitingLines = () => c().journalLine.count({ where: { currencyCode: 'SYP', amountBase: null } });
  beforeAll(async () => {
    h = (await makeDb())!;
    today = await todayOf(c());
    const country = (await c().country.create({ data: { code: 'XV', name: 'بلد', currencyCode: 'SYP', minorUnit: 0, timezone: 'UTC' } })).id;
    wh = (await c().warehouse.create({ data: { countryId: country, name: 'مخزن' } })).id;
    syp = (await createWallet(c(), { name: 'ليرة', currencyCode: 'SYP', kind: 'BANK', countryId: country, storeIds: [] }, user)).id;
    goods = (await c().costType.create({ data: { name: 'بضاعة', sortOrder: 90 } })).id;
  }, 60_000);
  afterAll(async () => h?.drop());

  it('off: a fetched rate leaves it waiting; the owner typing the rate rates it. On: the fetched rate is enough', async () => {
    await receive('أ');
    expect(await waitingLines()).toBeGreaterThan(0);
    const date = dayToDate(today);
    await c().exchangeRate.create({ data: { date, currencyCode: 'SYP', kind: 'AUTO', rate: '0.0001', source: 'auto' } });

    await setSetting(c(), 'rates.rateWaitingByAuto', false, null);
    const off = await rateWaiting(c(), {});
    expect(off.entries).toBe(0);
    expect(await waitingLines()).toBeGreaterThan(0);

    await setManualRate(c(), { day: today, code: 'SYP', rate: '0.0002', userId: null });
    const typed = await rateWaiting(c(), { code: 'SYP', day: today });
    expect(typed.entries).toBeGreaterThan(0);
    expect(await waitingLines()).toBe(0);

    // on (the default again): with only a fetched rate on another day's currency… the same day now has a typed one, so use a second receipt rated by the typed rate right away
    await setSetting(c(), 'rates.rateWaitingByAuto', true, null);
    await c().exchangeRate.deleteMany({ where: { kind: 'MANUAL', currencyCode: 'SYP' } });
    await receive('ب');
    expect(await waitingLines()).toBe(0); // a posting reads a fetched rate by itself, nothing waits
  });
});
