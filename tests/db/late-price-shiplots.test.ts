import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { ledgerIsBalanced } from '@/core/ledger/balance';
import { createItem } from '@/core/items/items';
import { D } from '@/core/money/decimal';
import { todayOf } from '@/core/rates/rates';
import { setSetting } from '@/core/settings/settings';
import { issueFifo } from '@/core/stock/issue';
import { priceBatch } from '@/core/stock/pricing';
import { receiveBatch } from '@/core/stock/receive';
import { createWallet } from '@/core/wallets/wallets';
import { hasDb, makeDb } from '../helpers/tempdb';

vi.stubEnv('ENCRYPTION_KEY', 'ab'.repeat(32));

/**
 * The example the owner is shown: a batch of 10 arrives with no price; 4 units leave on orders (3 on the road, 1 delivered); then the price arrives: 100 in all (10 a unit).
 * Today the 40 for the units that left sits in the price-difference expense and the lots stay at no cost. With the switch on: 30 → «مشحون», 10 → the cost of goods, the lots cost 10 a unit.
 */
describe.runIf(hasDb)('units that shipped before their batch had a price (real Postgres)', () => {
  let h: NonNullable<Awaited<ReturnType<typeof makeDb>>>;
  let today = '', wh = '', usd = '', goods = '';
  const c = () => h.client;
  const user = 'test-user';
  const run = async (name: string) => {
    const item = (await createItem(c(), { name, kind: 'MATERIAL' }, user)).id;
    const b = await receiveBatch(c(), { itemId: item, warehouseId: wh, day: today, qty: '10', costLines: [], noPrice: true, proofNote: 'بدون صورة — الفاتورة ورقية' } as never, user);
    await issueFifo(c(), { warehouseId: wh, itemId: item, qty: '4', type: 'SHIP', docType: 'ORDER', docId: `o-${name}`, key: `ship-${name}`, userId: user });
    await c().orderRef.create({ data: { id: `o-${name}`, orderNumber: `N-${name}`, storeId: 'store-x' } });
    const base = { orderId: `o-${name}`, itemId: item, warehouseId: wh, batchId: b.id, unitCostBase: null, valueBase: '0', eventKey: `ek-${name}` };
    await c().shipLot.create({ data: { ...base, orderItemId: 'oi-1', qty: '3', state: 'SHIPPED' } });
    await c().shipLot.create({ data: { ...base, orderItemId: 'oi-2', qty: '1', state: 'DELIVERED' } });
    await priceBatch(c(), { batchId: b.id, lines: [{ costTypeId: goods, amount: '100', walletId: usd }], day: today }, user);
    const sum = async (account: string) => D((await c().journalLine.aggregate({ where: { account, entry: { docType: 'BATCH', docId: b.id } }, _sum: { amountBase: true } }))._sum.amountBase ?? '0').toString();
    const lots = (await c().shipLot.findMany({ where: { batchId: b.id }, orderBy: { qty: 'desc' } })).map((l) => [l.state, l.unitCostBase?.toString() ?? null, l.valueBase.toString()]);
    return { expense: await sum('EXPENSE'), shippedOut: await sum('SHIPPED_OUT'), cogs: await sum('COGS'), lots };
  };

  beforeAll(async () => {
    h = (await makeDb())!;
    today = await todayOf(c());
    const country = (await c().country.create({ data: { code: 'XL', name: 'بلد', currencyCode: 'USD', minorUnit: 2, timezone: 'UTC' } })).id;
    wh = (await c().warehouse.create({ data: { countryId: country, name: 'مخزن' } })).id;
    usd = (await createWallet(c(), { name: 'دولار', currencyCode: 'USD', kind: 'BANK', countryId: country, storeIds: [] }, user)).id;
    goods = (await c().costType.create({ data: { name: 'بضاعة', sortOrder: 90 } })).id;
  }, 60_000);
  afterAll(async () => h?.drop());

  it('OFF (today): the 40 for the units that left is a price-difference expense; the lots stay at no cost', async () => {
    expect(await run('off')).toEqual({ expense: '40', shippedOut: '0', cogs: '0', lots: [['SHIPPED', null, '0'], ['DELIVERED', null, '0']] });
  });

  it('ON: 30 goes to «مشحون» and 10 to the cost of goods, the price-difference expense is zero, the lots cost 10 a unit; the books stay balanced', async () => {
    await setSetting(c(), 'stock.valueShippedLotsAtLatePrice', true, null);
    expect(await run('on')).toEqual({ expense: '0', shippedOut: '30', cogs: '10', lots: [['SHIPPED', '10', '30'], ['DELIVERED', '10', '10']] });
    expect((await ledgerIsBalanced(c())).ok).toBe(true);
  });
});
