import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { defaultUnitId } from '@/core/items/items';
import { linkProduct, type OmsProduct } from '@/core/items/auto-link';
import { OMS } from '@/core/links/contract';
import { saveLink } from '@/core/links/state';
import { todayOf } from '@/core/rates/rates';
import { setSetting } from '@/core/settings/settings';
import { receiveBatch } from '@/core/stock/receive';
import { createWallet } from '@/core/wallets/wallets';
import { hasDb, makeDb } from '../helpers/tempdb';

vi.stubEnv('ENCRYPTION_KEY', 'ab'.repeat(32));

/** An item that already holds units when it is tied to a product for the FIRST time tells the counter what it holds, once. */
describe.runIf(hasDb)('the opening fill of the counter (real Postgres)', () => {
  let h: NonNullable<Awaited<ReturnType<typeof makeDb>>>;
  let today = '', w1 = '', w2 = '', usd = '', goods = '';
  const c = () => h.client;
  const user = 'test-user';
  const products: OmsProduct[] = ['p-1', 'p-2'].map((id) => ({ id, store_id: 'store-1', name: `منتج ${id}`, sku: id.toUpperCase(), variants: [] }) as unknown as OmsProduct);
  const stockOps = async () => (await c().outbox.findMany({ where: { path: 'api/v1/erp/stock/apply' }, orderBy: { id: 'asc' } })).map((m) => (m.body as { ops: { op: string; warehouse_id: string; variant_key: string; qty: number }[] }).ops[0]!);
  const buy = (itemId: string, warehouseId: string, qty: string, variantId?: string) =>
    receiveBatch(c(), { itemId, warehouseId, day: today, qty, variants: variantId ? [{ itemVariantId: variantId, qty }] : undefined, costLines: [{ costTypeId: goods, amount: '10', walletId: usd }], proofNote: 'بدون صورة — الفاتورة ورقية' }, user);

  beforeAll(async () => {
    h = (await makeDb())!;
    today = await todayOf(c());
    const country = (await c().country.create({ data: { code: 'XO', name: 'بلد', currencyCode: 'USD', minorUnit: 2, timezone: 'UTC' } })).id;
    w1 = (await c().warehouse.create({ data: { countryId: country, name: 'مخزن 1' } })).id;
    w2 = (await c().warehouse.create({ data: { countryId: country, name: 'مخزن 2' } })).id;
    usd = (await createWallet(c(), { name: 'دولار', currencyCode: 'USD', kind: 'BANK', countryId: country, storeIds: [] }, user)).id;
    goods = (await c().costType.create({ data: { name: 'بضاعة', sortOrder: 90 } })).id;
    const unitId = await defaultUnitId(c());
    await c().item.create({ data: { id: 'it-1', sku: 'IT-1', name: 'صنف فيه مخزون', kind: 'PRODUCT', sourcing: 'READY', unitId } });
    await c().item.create({ data: { id: 'it-2', sku: 'IT-2', name: 'صنف ثاني', kind: 'PRODUCT', sourcing: 'READY', unitId } });
    await c().registrySnapshot.create({ data: { source: OMS, data: { products, pairs: [] } as object } });
    await saveLink(c(), OMS, { url: 'http://127.0.0.1:4010', key: 'test-fake-oms-key-ABCD1234', signing: 'test-fake-oms-signing-WXYZ9876', enabled: true }, null);
    await setSetting(c(), 'links.oms.pushCounters', 'on', null);
  }, 60_000);
  afterAll(async () => h?.drop());

  it('the first tie queues one RECEIPT per warehouse for what is on hand; a second tie of the same item queues nothing; nothing held = nothing queued', async () => {
    await buy('it-1', w1, '5');
    await buy('it-1', w1, '3');
    await buy('it-1', w2, '4');
    expect(await stockOps()).toEqual([]); // untied: nothing reaches the counter
    await linkProduct(c(), 'p-1', 'it-1', user);
    const ops = await stockOps();
    expect(ops.map((o) => [o.op, o.warehouse_id, o.qty]).sort()).toEqual([['RECEIPT', w1, 8], ['RECEIPT', w2, 4]].sort());
    await linkProduct(c(), 'p-2', 'it-1', user); // a second product of the same item: the counter already holds the units
    expect(await stockOps()).toHaveLength(2);
  });

  it('an item that holds nothing queues nothing when tied', async () => {
    const before = (await stockOps()).length;
    await c().registrySnapshot.update({ where: { source: OMS }, data: { data: { products: [...products, { id: 'p-3', store_id: 'store-1', name: 'منتج 3', sku: 'P-3', variants: [] }], pairs: [] } as object } });
    await linkProduct(c(), 'p-3', 'it-2', user);
    expect((await stockOps()).length).toBe(before);
  });
});
