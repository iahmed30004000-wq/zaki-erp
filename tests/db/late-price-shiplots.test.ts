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
  const run = async (name: string, qty = '10', total = '100', spec: [string, string][] = [['3', 'SHIPPED'], ['1', 'DELIVERED']]) => {
    const item = (await createItem(c(), { name, kind: 'MATERIAL' }, user)).id;
    const b = await receiveBatch(c(), { itemId: item, warehouseId: wh, day: today, qty, costLines: [], noPrice: true, proofNote: 'بدون صورة — الفاتورة ورقية' } as never, user);
    await issueFifo(c(), { warehouseId: wh, itemId: item, qty: String(spec.reduce((n, [q]) => n + Number(q), 0)), type: 'SHIP', docType: 'ORDER', docId: `o-${name}`, key: `ship-${name}`, userId: user });
    await c().orderRef.create({ data: { id: `o-${name}`, orderNumber: `N-${name}`, storeId: 'store-x' } });
    const base = { orderId: `o-${name}`, itemId: item, warehouseId: wh, batchId: b.id, unitCostBase: null, valueBase: '0', eventKey: `ek-${name}` };
    for (const [i, [q, state]] of spec.entries()) await c().shipLot.create({ data: { ...base, orderItemId: `oi-${i}`, qty: q, state } });
    await priceBatch(c(), { batchId: b.id, lines: [{ costTypeId: goods, amount: total, walletId: usd }], day: today }, user);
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

  it('ON, rounding: three lots of 1 from a batch of 3 priced 100 — the shares (33.333 each) never move more than the price difference held, and the expense ends at zero or a thousandth', async () => {
    const r = await run('round', '3', '100', [['1', 'SHIPPED'], ['1', 'SHIPPED'], ['1', 'DELIVERED']]);
    expect(D(r.expense).abs().lessThanOrEqualTo(D('0.001'))).toBe(true);
    expect(D(r.expense).isNegative()).toBe(false);
    expect(D(r.shippedOut).plus(D(r.cogs)).plus(D(r.expense)).toString()).toBe('100');
    expect((await ledgerIsBalanced(c())).ok).toBe(true);
  });

  it('ON with only a lot that already left the order flow (returned): nothing is moved, its share stays in the price difference', async () => {
    const r = await run('returned', '10', '100', [['2', 'RETURNED']]);
    expect(r).toEqual({ expense: '20', shippedOut: '0', cogs: '0', lots: [['RETURNED', null, '0']] });
  });
});
