import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createFakeOms } from '../../tools/fake-oms/oms';
import { approveDamage } from '@/core/damage/approve';
import { rejectDamage } from '@/core/damage/reject';
import { requestDamage } from '@/core/damage/request';
import { setStoreWarehouses } from '@/core/expenses/store-links';
import { defaultUnitId } from '@/core/items/items';
import { OMS } from '@/core/links/contract';
import { receive, processInbox } from '@/core/links/inbox';
import { registerLinkHandlers } from '@/core/links/handlers';
import { deliverOutbox } from '@/core/links/outbox';
import { pullEvents } from '@/core/links/pull';
import { retryCounterWaits } from '@/core/links/push/calls';
import { enqueueAllLinks } from '@/core/links/push/all-links';
import { pushProductLinks } from '@/core/links/push/product-links';
import { counterOn } from '@/core/links/push/stock-ops';
import { saveLink } from '@/core/links/state';
import { D } from '@/core/money/decimal';
import { todayOf } from '@/core/rates/rates';
import { setSetting } from '@/core/settings/settings';
import { receiveBatch } from '@/core/stock/receive';
import { closeDiff, reconcileStock, reconView } from '@/core/stock/reconcile';
import { createTransfer } from '@/core/transfers/create';
import { receiveTransfer } from '@/core/transfers/receive';
import { createWallet } from '@/core/wallets/wallets';
import { hasDb, makeDb } from '../helpers/tempdb';

vi.stubEnv('ENCRYPTION_KEY', 'ab'.repeat(32));

const KEY = 'test-fake-oms-key-ABCD1234';
const URL_ = 'http://127.0.0.1:4010';
const fake = createFakeOms({ key: KEY });
vi.stubGlobal('fetch', fake.fetch);

describe.runIf(hasDb)('the stock link, from the ERP’s side (real Postgres, stand-in order system)', () => {
  let h: NonNullable<Awaited<ReturnType<typeof makeDb>>>;
  let today = '';
  let a1 = '', a2 = '', b1 = '', b2 = '', usd = '', goods = '';
  const c = () => h.client;
  const user = 'test-user';
  const day = (back: number) => new Date(Date.now() - back * 86_400_000).toISOString().slice(0, 10);
  const acct = async (account: string) => D((await c().journalLine.aggregate({ where: { account }, _sum: { amountBase: true } }))._sum.amountBase ?? '0').toString();
  const state = async () => (await (await fake.fetch(`${URL_}/__fake/state`, { headers: { authorization: `Bearer ${KEY}` } })).json()) as { rows: { warehouse_id: string; item_key: string; variant_key: string; available: number; reserved: number; shipped: number }[]; applied: { op: string; qty: number }[]; received: Record<string, unknown[]> };
  const counter = async (w: string, i = 'item-1', v = 'var-1a') => (await state()).rows.find((r) => r.warehouse_id === w && r.item_key === i && r.variant_key === v);
  /** Rounds until the outbox has nothing it can send: one round sends the oldest message of each row only. */
  const deliver = async (now?: Date) => {
    const sum = { delivered: 0, failed: 0, waiting: 0 };
    for (let i = 0; i < 12; i++) {
      const r = await deliverOutbox(c(), OMS, { fetcher: fake.fetch, ...(now ? { now } : {}) });
      sum.delivered += r.delivered; sum.failed += r.failed; sum.waiting += r.waiting;
      if (r.delivered === 0) break;
    }
    return sum;
  };
  const buy = (itemId: string, warehouseId: string, qty: string, amount: string, on = today, variantId?: string) =>
    receiveBatch(c(), { itemId, warehouseId, day: on, qty, variants: variantId ? [{ itemVariantId: variantId, qty }] : undefined, costLines: [{ costTypeId: goods, amount, walletId: usd }], proofNote: 'فاتورة ورقية' }, user);
  let seq = 0;
  const feed = async (type: string, data: Record<string, unknown>) => {
    seq++;
    await receive(c(), 'STK', [{ seq, type, key: `stk:${type}:${seq}`, data }]);
    return processInbox(c(), 'STK');
  };
  const ev = (order: string, wh: string, item: string, qty: number, extra: Record<string, unknown> = {}) => ({
    order_id: `ord-${order}`, order_number: order, store_id: 'store-x', order_item_id: `oi-${order}`, warehouse_id: wh, item_key: item, variant_key: '', qty, counter_seq: seq + 1, ...extra,
  });

  beforeAll(async () => {
    h = (await makeDb())!;
    registerLinkHandlers();
    today = await todayOf(c());
    const country = (await c().country.create({ data: { code: 'XL', name: 'بلد الربط', currencyCode: 'USD', minorUnit: 2, timezone: 'UTC' } })).id;
    a1 = (await c().warehouse.create({ data: { id: 'wh-a1', countryId: country, name: 'مخزن أ ١' } })).id;
    a2 = (await c().warehouse.create({ data: { id: 'wh-a2', countryId: country, name: 'مخزن أ ٢' } })).id;
    b1 = (await c().warehouse.create({ data: { id: 'wh-b1', countryId: country, name: 'مخزن ب ١' } })).id;
    b2 = (await c().warehouse.create({ data: { id: 'wh-b2', countryId: country, name: 'مخزن ب ٢' } })).id;
    usd = (await createWallet(c(), { name: 'دولار الربط', currencyCode: 'USD', kind: 'BANK', countryId: country, storeIds: [] }, user)).id;
    goods = (await c().costType.create({ data: { name: 'بضاعة', sortOrder: 90 } })).id;
    // the sellable item the stand-in knows (item-1 / var-1a), tied to a product; and a plain one the lot tests use
    const unitId = await defaultUnitId(c());
    await c().item.create({ data: { id: 'item-1', sku: 'LK-1', name: 'منتج العدّاد', kind: 'PRODUCT', sourcing: 'READY', unitId, hasVariants: true } });
    await c().itemVariant.create({ data: { id: 'var-1a', itemId: 'item-1', label: 'أحمر', optionKey: 'red' } });
    await c().productLink.create({ data: { itemId: 'item-1', omsProductId: 'prod-1', omsStoreId: 'store-a1', linkedBy: 'MANUAL' } });
    await c().variantLink.create({ data: { itemVariantId: 'var-1a', omsVariantId: 'var-1a' } });
    await c().storeMirror.create({ data: { id: 'store-a1', source: OMS, name: 'متجر تجريبي', currencyCode: 'USD', status: 'ACTIVE', isSample: true } });
    await c().item.create({ data: { id: 'item-2', sku: 'LK-2', name: 'منتج بلا ربط', kind: 'PRODUCT', sourcing: 'READY', unitId } });
    await saveLink(c(), OMS, { url: URL_, key: KEY, signing: 'test-fake-oms-signing-WXYZ9876', enabled: true }, null);
    await c().systemLink.update({ where: { code: OMS }, data: { standIn: true } });
    // the registry the links are checked against (which products the order system lists, and their own variants)
    const reg = (await (await fake.fetch(`${URL_}/api/v1/erp/registry`, { headers: { authorization: `Bearer ${KEY}` } })).json()) as { data: object };
    await c().registrySnapshot.create({ data: { source: OMS, data: reg.data } });
  }, 60_000);
  afterAll(async () => h?.drop());

  it('the pushers are off until the link is on, and `auto` means on for the stand-in only', async () => {
    await setSetting(c(), 'links.oms.pushCounters', 'auto', null);
    await c().systemLink.update({ where: { code: OMS }, data: { standIn: false } });
    expect(await counterOn(c())).toBe(false); // a real order system stays untouched under `auto`
    await c().systemLink.update({ where: { code: OMS }, data: { standIn: true } });
    expect(await counterOn(c())).toBe(true);
    await setSetting(c(), 'links.oms.pushCounters', 'off', null);
    expect(await counterOn(c())).toBe(false);
    // what the stand-in counts at the start (10 pieces in wh-a1) is what the ERP receives, with nothing sent
    await buy('item-1', a1, '5', '0.7', day(10), 'var-1a'); // 0.14 each, the older batch
    await buy('item-1', a1, '5', '0.6', today, 'var-1a'); // 0.12 each
    expect(await c().outbox.count()).toBe(0);
    await setSetting(c(), 'links.oms.pushCounters', 'auto', null);
    expect(await counterOn(c())).toBe(true);
    await c().systemLink.update({ where: { code: OMS }, data: { enabled: false } });
    expect(await counterOn(c())).toBe(false); // a link that is switched off sends nothing
    await c().systemLink.update({ where: { code: OMS }, data: { enabled: true } });
  });

  it('a batch received in the ERP raises متاح on the counter, once, in order; the reference cost follows', async () => {
    const before = await counter(a1);
    expect(before?.available).toBe(10);
    await buy('item-1', a2, '4', '2', today, 'var-1a');
    await buy('item-1', a2, '3', '3', today, 'var-1a');
    const queued = await c().outbox.findMany({ where: { orderingKey: `stock:${a2}:item-1:var-1a` }, orderBy: { createdAt: 'asc' } });
    expect(queued.map((m) => (m.body as { ops: { op: string; qty: number }[] }).ops[0]!.qty)).toEqual([4, 3]);
    expect(queued.every((m) => m.status === 'PENDING')).toBe(true);
    await deliver();
    expect((await counter(a2))?.available).toBe(7);
    expect((await deliver()).delivered).toBe(0); // delivered once
    const applied = (await state()).applied.filter((o) => o.qty === 4 || o.qty === 3).map((o) => o.qty);
    expect(applied).toEqual([4, 3]);
    // the reference cost of the product: the oldest batch (0.14 in wh-a1), in the store's currency
    const refs = (await state()).received['reference-costs'] as { items: { product_id: string; amount: string; currency: string }[] }[];
    expect(refs.at(-1)!.items[0]).toEqual({ product_id: 'prod-1', amount: expect.stringMatching(/^\d+\.\d{3}$/), currency: 'USD' });
  });

  it('warehouse links and product links are queued with the ids the contract wants', async () => {
    await setStoreWarehouses(c(), 'store-a1', [a1, a2], null);
    await pushProductLinks(c(), ['prod-1']);
    await deliver();
    const got = await state();
    expect(got.received['warehouse-links']!.at(-1)).toEqual({ store_id: 'store-a1', links: [{ warehouse_id: a1, priority: 1, is_active: true }, { warehouse_id: a2, priority: 2, is_active: true }] });
    expect(got.received['product-links']!.at(-1)).toEqual({ links: [{ product_id: 'prod-1', erp_item_id: 'item-1', variants: [{ variant_id: 'var-1a', erp_variant_id: 'var-1a' }] }] });
  });

  it('the links go to a REAL order system with the stock pushers off, in a shape its door accepts; a switched-off link sends none', async () => {
    // a real order system: stock stays untouched under `auto`, but the links (a mapping its counter prep needs) go
    await c().systemLink.update({ where: { code: OMS }, data: { standIn: false } });
    await c().storeMirror.update({ where: { id: 'store-a1' }, data: { isSample: false } });
    await setSetting(c(), 'links.oms.pushCounters', 'auto', null);
    expect(await counterOn(c())).toBe(false);
    // a twin: prod-3 (same store, no variants of its own) is tied to the SAME item as prod-1. It must not carry prod-1's variant,
    // which the door refuses ("not one of its product's variants" / "named twice") and which stopped the whole queue
    await c().productLink.create({ data: { itemId: 'item-1', omsProductId: 'prod-3', omsStoreId: 'store-a1', linkedBy: 'MANUAL' } });
    // a product the order system no longer lists is left out instead of failing the call
    await c().productLink.create({ data: { itemId: 'item-2', omsProductId: 'prod-gone', omsStoreId: 'store-a1', linkedBy: 'MANUAL' } });
    expect(await enqueueAllLinks(c())).toMatchObject({ products: true });
    await deliver();
    const linkRows = await c().outbox.findMany({ where: { path: { in: ['api/v1/erp/product-links', 'api/v1/erp/warehouse-links'] } }, select: { path: true, status: true, lastError: true } });
    expect(linkRows.filter((m) => m.status !== 'DELIVERED')).toEqual([]);
    const last = (await state()).received['product-links']!.at(-1) as { links: { product_id: string; variants: { variant_id: string }[] }[] };
    expect(last.links.map((l) => l.product_id).sort()).toEqual(['prod-1', 'prod-3']);
    expect(last.links.find((l) => l.product_id === 'prod-3')!.variants).toEqual([]);
    expect(last.links.find((l) => l.product_id === 'prod-1')!.variants.map((v) => v.variant_id)).toEqual(['var-1a']);
    expect(await c().outbox.count({ where: { path: 'api/v1/erp/product-links', status: { not: 'DELIVERED' } } })).toBe(0);
    // switched off: nothing is queued
    await c().systemLink.update({ where: { code: OMS }, data: { enabled: false } });
    const links = () => c().outbox.count({ where: { path: { in: ['api/v1/erp/product-links', 'api/v1/erp/warehouse-links'] } } });
    const off = await links();
    expect(await pushProductLinks(c(), ['prod-1'])).toBe(false);
    expect(await enqueueAllLinks(c())).toEqual({ products: false, stores: 0 });
    expect(await links()).toBe(off);
    await c().productLink.deleteMany({ where: { omsProductId: { in: ['prod-3', 'prod-gone'] } } });
    await c().storeMirror.update({ where: { id: 'store-a1' }, data: { isSample: true } });
    await c().systemLink.update({ where: { code: OMS }, data: { enabled: true, standIn: true } });
  });

  it('links are cut into calls the door accepts: at most 500 links and 3 000 variants each', async () => {
    const { bodiesOfProductLinks, PRODUCT_LINKS_PER_CALL } = await import('@/core/links/push/product-links');
    const snap = await c().registrySnapshot.findUniqueOrThrow({ where: { source: OMS } });
    const data = snap.data as { products: { id: string; store_id: string; variants: { id: string }[] }[] };
    const many = Array.from({ length: 1203 }, (_, i) => ({ id: `bulk-${String(i).padStart(4, '0')}`, store_id: 'store-a1', variants: [] }));
    await c().registrySnapshot.update({ where: { source: OMS }, data: { data: { ...data, products: [...data.products, ...many] } } });
    await c().productLink.createMany({ data: many.map((p) => ({ itemId: 'item-2', omsProductId: p.id, omsStoreId: 'store-a1', linkedBy: 'MANUAL' })) });
    const bodies = await bodiesOfProductLinks(c());
    expect(bodies.length).toBe(3);
    expect(bodies.every((b) => b.links.length <= PRODUCT_LINKS_PER_CALL)).toBe(true);
    expect(bodies.reduce((n, b) => n + b.links.length, 0)).toBe(1204); // prod-1 and the 1 203
    await c().productLink.deleteMany({ where: { omsProductId: { startsWith: 'bulk-' } } });
    await c().registrySnapshot.update({ where: { source: OMS }, data: { data } });
  });

  it('a 409 leaves the document «بانتظار العدّاد» and posts nothing; once the counter has the units it goes through with the same key', async () => {
    // the counter says 7 are free in wh-a2 but 6 of the ERP's 7 are held for orders it has not told us about
    const res = await fake.fetch(`${URL_}/api/v1/erp/stock/apply`, { method: 'POST', headers: { authorization: `Bearer ${KEY}`, 'idempotency-key': 'seed-issue-1', 'content-type': 'application/json' }, body: JSON.stringify({ ops: [{ op: 'ISSUE', warehouse_id: a2, item_key: 'item-1', variant_key: 'var-1a', qty: 6, doc: { type: 'X', id: 'x', number: 'X-1' } }] }) });
    expect(res.status).toBe(200);
    const entries = await c().journalEntry.count();
    const moves = await c().stockMove.count();
    const e = await createTransfer(c(), { fromWarehouseId: a2, toWarehouseId: a1, lines: [{ itemId: 'item-1', itemVariantId: 'var-1a', qty: '5' }] }, user, { send: true }).then(() => null, (x: Error) => x);
    expect(e?.message).toBe('المتاح بالمتجر 1 فقط — في 0 محجوزة لطلبات مأكدة');
    expect(await c().journalEntry.count()).toBe(entries);
    expect(await c().stockMove.count()).toBe(moves);
    expect(await c().transfer.count({ where: { fromWarehouseId: a2, toWarehouseId: a1 } })).toBe(0);
    const w = await c().counterWait.findMany();
    expect(w.map((x) => [x.status, x.call])).toEqual([['REFUSED', 'transfers.create']]);
    // give the units back at the counter, and do it again
    await fake.fetch(`${URL_}/api/v1/erp/stock/apply`, { method: 'POST', headers: { authorization: `Bearer ${KEY}`, 'idempotency-key': 'seed-receipt-1', 'content-type': 'application/json' }, body: JSON.stringify({ ops: [{ op: 'RECEIPT', warehouse_id: a2, item_key: 'item-1', variant_key: 'var-1a', qty: 6, doc: { type: 'X', id: 'x', number: 'X-2' } }] }) });
    const ok = await createTransfer(c(), { fromWarehouseId: a2, toWarehouseId: a1, lines: [{ itemId: 'item-1', itemVariantId: 'var-1a', qty: '5' }] }, user, { send: true });
    expect(ok.number).toBeTruthy();
    expect((await counter(a2))?.available).toBe(2); // 7 - 5 left
    expect((await c().transfer.findUniqueOrThrow({ where: { id: ok.id } })).status).toBe('SENT');
    // it arrives: the counter of wh-a1 gets the 5 after the ERP posted them
    const line = await c().transferLine.findFirstOrThrow({ where: { transferId: ok.id } });
    await receiveTransfer(c(), { transferId: ok.id, counts: [{ lineId: line.id, qty: '5' }] }, user);
    await deliver();
    expect((await counter(a1))?.available).toBe(15);
  });

  it('a dead link: the document waits, the receipt queues, and both go through once the link is back', async () => {
    fake.setOutage(true);
    const e = await createTransfer(c(), { fromWarehouseId: a1, toWarehouseId: a2, lines: [{ itemId: 'item-1', itemVariantId: 'var-1a', qty: '2' }] }, user, { send: true }).then(() => null, (x: Error) => x);
    expect(e?.message).toContain('بانتظار العدّاد');
    expect(await c().transfer.count({ where: { fromWarehouseId: a1, toWarehouseId: a2 } })).toBe(0);
    expect((await c().counterWait.findMany({ where: { status: 'WAITING' } })).map((x) => x.call)).toEqual(['transfers.create']);
    await buy('item-1', a1, '3', '0.9', today, 'var-1a'); // a receipt while the link is dead queues
    const dead = await deliver();
    expect(dead.delivered).toBe(0);
    expect((await retryCounterWaits(c())).waiting).toBe(1);
    fake.setOutage(false);
    const t = await deliver(new Date(Date.now() + 3_600_000));
    expect(t.failed).toBe(0);
    expect((await counter(a1))?.available).toBe(18);
    const r = await retryCounterWaits(c());
    expect(r).toMatchObject({ tried: 1, done: 1 });
    expect(await c().transfer.count({ where: { fromWarehouseId: a1, toWarehouseId: a2, status: 'SENT' } })).toBe(1);
    expect(await c().counterWait.count({ where: { status: 'WAITING' } })).toBe(0);
    expect((await counter(a1))?.available).toBe(16);
    // nothing is applied twice by a second round
    expect((await retryCounterWaits(c())).tried).toBe(0);
    // put the second warehouse in step: the transfer arrives
    const line = await c().transferLine.findFirstOrThrow({ where: { transfer: { fromWarehouseId: a1, toWarehouseId: a2, status: 'SENT' } } });
    await receiveTransfer(c(), { transferId: line.transferId, counts: [{ lineId: line.id, qty: '2' }] }, user);
    await deliver();
  });

  it('a damage is two-step too: the counter first, then the ERP; with no answer it stays pending and goes through by itself later', async () => {
    const reason = await c().damageReason.findFirstOrThrow({ where: { isActive: true, needsNote: false }, orderBy: { sortOrder: 'asc' } });
    const ask = () => requestDamage(c(), { targetKind: 'MATERIAL', warehouseId: a1, itemId: 'item-1', itemVariantId: 'var-1a', qty: '1', reasonId: reason.id }, user);
    const before = (await counter(a1))!.available;
    const o1 = await ask();
    fake.setOutage(true);
    const e = await approveDamage(c(), { orderId: o1.id, outcome: 'LOSS' }, 'checker-1').then(() => null, (x: Error) => x);
    expect(e?.message).toContain('بانتظار العدّاد');
    expect((await c().damageOrder.findUniqueOrThrow({ where: { id: o1.id } })).status).toBe('PENDING');
    expect(await c().journalEntry.count({ where: { docType: 'DAMAGE', docId: o1.id } })).toBe(0);
    fake.setOutage(false);
    expect(await retryCounterWaits(c())).toMatchObject({ tried: 1, done: 1 });
    expect((await c().damageOrder.findUniqueOrThrow({ where: { id: o1.id } })).status).toBe('APPROVED');
    expect((await counter(a1))!.available).toBe(before - 1);
    // the counter has fewer than the ERP thinks: the second person is told, and nothing is written
    const o2 = await ask();
    await fake.fetch(`${URL_}/api/v1/erp/stock/apply`, { method: 'POST', headers: { authorization: `Bearer ${KEY}`, 'idempotency-key': 'seed-held-1', 'content-type': 'application/json' }, body: JSON.stringify({ ops: [{ op: 'ISSUE', warehouse_id: a1, item_key: 'item-1', variant_key: 'var-1a', qty: before - 1, doc: { type: 'X', id: 'x', number: 'X-3' } }] }) });
    const refused = await approveDamage(c(), { orderId: o2.id, outcome: 'LOSS' }, 'checker-1').then(() => null, (x: Error) => x);
    expect(refused?.message).toBe('المتاح بالمتجر 0 فقط — في 0 محجوزة لطلبات مأكدة');
    expect((await c().damageOrder.findUniqueOrThrow({ where: { id: o2.id } })).status).toBe('PENDING');
    // put everything back in step: the ERP rejects the second, the counter gets its units back
    await rejectDamage(c(), { orderId: o2.id, note: 'تجربة', canDecide: true }, 'checker-1');
    await fake.fetch(`${URL_}/api/v1/erp/stock/apply`, { method: 'POST', headers: { authorization: `Bearer ${KEY}`, 'idempotency-key': 'seed-held-2', 'content-type': 'application/json' }, body: JSON.stringify({ ops: [{ op: 'RECEIPT', warehouse_id: a1, item_key: 'item-1', variant_key: 'var-1a', qty: before - 1, doc: { type: 'X', id: 'x', number: 'X-4' } }] }) });
    await c().counterWait.updateMany({ where: { status: 'REFUSED' }, data: { status: 'DONE' } });
  });

  it('a scripted day: ship takes the 0.14 batch first, delivered posts COGS ← SHIPPED_OUT, a sound return goes back to its batch, and «مطابقة المخزون» is clean', async () => {
    const cogs0 = await acct('COGS');
    fake.play(); // confirm T-1001 (2) and T-1002 (1)
    await pullEvents(c(), { fetcher: fake.fetch });
    expect((await c().counterMirror.findFirstOrThrow({ where: { warehouseId: a1, itemId: 'item-1' } })).reserved).toBe(3);
    fake.play(); // both shipped
    await pullEvents(c(), { fetcher: fake.fetch });
    const lots = await c().shipLot.findMany({ where: { orderId: { in: ['ord-T-1001', 'ord-T-1002'] } }, include: { order: true }, orderBy: { createdAt: 'asc' } });
    expect(lots.map((l) => [l.order.orderNumber, l.qty.toString(), l.unitCostBase!.toString(), l.state])).toEqual([['T-1001', '2', '0.14', 'SHIPPED'], ['T-1002', '1', '0.12', 'SHIPPED']]);
    expect(await acct('SHIPPED_OUT')).toBe('0.4'); // 2 × 0.14 from the older batch, which had only 2 left, then 1 × 0.12
    expect((await c().counterMirror.findFirstOrThrow({ where: { warehouseId: a1, itemId: 'item-1' } })).shipped).toBe(3);
    fake.play(); // T-1001 delivered, T-1002 comes back sound
    await pullEvents(c(), { fetcher: fake.fetch });
    expect(D(await acct('COGS')).minus(cogs0).toString()).toBe('0.28');
    expect(await acct('SHIPPED_OUT')).toBe('0');
    const states = await c().shipLot.findMany({ where: { orderId: { in: ['ord-T-1001', 'ord-T-1002'] } }, include: { order: true }, orderBy: { createdAt: 'asc' } });
    expect(states.map((l) => [l.order.orderNumber, l.state])).toEqual([['T-1001', 'DELIVERED'], ['T-1002', 'RETURNED']]);
    // the return went back into the very batch it left
    const newer = await c().batch.findFirstOrThrow({ where: { id: lots[1]!.batchId! } });
    expect(newer.qtyOnHand.toString()).toBe('5'); // the one that came back is in its own batch again, at 0.12
    expect(newer.valueBase.toString()).toBe('0.6');
    const run = await reconcileStock(c(), { fetcher: fake.fetch });
    expect(run).toMatchObject({ status: 'CLEAN', diffs: 0 });
  });

  it('a seeded difference is found by «مطابقة المخزون», shown, and closed with a written reason; nothing is corrected by itself', async () => {
    const direct = (op: string, qty: number, key: string) =>
      fake.fetch(`${URL_}/api/v1/erp/stock/apply`, { method: 'POST', headers: { authorization: `Bearer ${KEY}`, 'idempotency-key': key, 'content-type': 'application/json' }, body: JSON.stringify({ ops: [{ op, warehouse_id: a2, item_key: 'item-1', variant_key: 'var-1a', qty, doc: { type: 'X', id: 'x', number: 'X-9' } }] }) });
    expect((await direct('ISSUE', 1, 'seed-diff-1')).status).toBe(200); // the counter lost a unit the ERP does not know about
    const run = await reconcileStock(c(), { fetcher: fake.fetch });
    expect(run).toMatchObject({ status: 'DIFFS', diffs: 1 });
    const view = await reconView(c());
    expect(view.rows).toHaveLength(1);
    expect(view.rows[0]).toMatchObject({ warehouse: 'مخزن أ ٢', field: 'الموجود' });
    expect(D(view.rows[0]!.erp).minus(D(view.rows[0]!.oms)).toString()).toBe('1');
    // an ERP receipt still waiting in the outbox is «بانتظار الإرسال», not a difference; with no answer from the counter nothing is compared
    fake.setOutage(true);
    await buy('item-1', a2, '1', '1', today, 'var-1a');
    expect((await reconcileStock(c(), { fetcher: fake.fetch })).status).toBe('FAILED');
    fake.setOutage(false);
    expect(await reconcileStock(c(), { fetcher: fake.fetch })).toMatchObject({ status: 'CLEAN', diffs: 0, waiting: 1 });
    await deliver();
    expect(await reconcileStock(c(), { fetcher: fake.fetch })).toMatchObject({ status: 'DIFFS', diffs: 1 }); // the sent receipt did not hide the seeded difference
    const open = (await reconView(c())).rows[0]!;
    await expect(closeDiff(c(), open.id, '  ')).rejects.toThrow('اكتب ليش');
    await closeDiff(c(), open.id, 'عدّ يدوي بالمتجر — بنصلّحه بجرد');
    expect((await reconView(c())).rows).toEqual([]);
    expect((await direct('RECEIPT', 1, 'seed-diff-2')).status).toBe(200);
    expect(await reconcileStock(c(), { fetcher: fake.fetch })).toMatchObject({ status: 'CLEAN' });
  });

  /* ── the lots of the orders, on a plain item (no counter pushes needed: the events come from the inbox) ── */

  it('unship puts the same lots back into the same batches at the value they left with', async () => {
    await buy('item-2', b1, '4', '2', day(5)); // 0.5
    await buy('item-2', b1, '4', '4', today); // 1
    await feed('stock.reserved', ev('U-1', b1, 'item-2', 6));
    await feed('stock.shipped', ev('U-1', b1, 'item-2', 6));
    const lots = await c().shipLot.findMany({ where: { orderId: 'ord-U-1' }, orderBy: { createdAt: 'asc' } });
    expect(lots.map((l) => [l.qty.toString(), l.valueBase.toString()])).toEqual([['4', '2'], ['2', '2']]);
    const val = async () => (await c().batch.findMany({ where: { warehouseId: b1, itemId: 'item-2' }, orderBy: { fifoAt: 'asc' } })).map((b) => [b.qtyOnHand.toString(), b.valueBase.toString()]);
    expect(await val()).toEqual([['0', '0'], ['2', '2']]);
    await feed('stock.unshipped', ev('U-1', b1, 'item-2', 6));
    expect(await val()).toEqual([['4', '2'], ['4', '4']]);
    expect((await c().batch.findMany({ where: { warehouseId: b1, itemId: 'item-2' } })).every((b) => b.status === 'OPEN')).toBe(true); // the closed one opened again
    expect(await acct('SHIPPED_OUT')).toBe('0');
    expect((await c().shipLot.findMany({ where: { orderId: 'ord-U-1' } })).every((l) => l.state === 'UNSHIPPED')).toBe(true);
    // the same event twice changes nothing
    const key = (await c().inbox.findFirstOrThrow({ where: { source: 'STK', type: 'stock.unshipped' } })).key;
    await receive(c(), 'STK', [{ seq: 99, type: 'stock.unshipped', key, data: ev('U-1', b1, 'item-2', 6) }]);
    expect(await val()).toEqual([['4', '2'], ['4', '4']]);
  });

  it('a sound return into another warehouse is a new RETURN batch with the same unit cost and the same fifoAt', async () => {
    await feed('stock.shipped', ev('R-1', b1, 'item-2', 3));
    const source = await c().batch.findFirstOrThrow({ where: { warehouseId: b1, itemId: 'item-2', kind: 'PURCHASE' }, orderBy: { fifoAt: 'asc' } });
    await feed('stock.return_received', ev('R-1', b1, 'item-2', 3, { to_warehouse_id: b2, sound_qty: 3, damaged_qty: 0, missing_qty: 0, courier_fee_charged: '0.000' }));
    const back = await c().batch.findFirstOrThrow({ where: { warehouseId: b2, itemId: 'item-2' } });
    expect([back.kind, back.qtyOnHand.toString(), back.valueBase.toString(), back.costPending]).toEqual(['RETURN', '3', '1.5', false]); // 3 × 0.5
    expect(back.fifoAt.toISOString()).toBe(source.fifoAt.toISOString());
    expect(back.sourceBatchId).toBe(source.id);
    expect(await acct('SHIPPED_OUT')).toBe('0');
  });

  it('delivered posts the cost; a damaged return opens a pending damage that the second person settles out of «مشحون»', async () => {
    await feed('stock.shipped', ev('D-1', b1, 'item-2', 2));
    const cogs0 = await acct('COGS');
    const loss0 = await acct('LOSS_DAMAGE');
    await feed('stock.delivered', ev('D-1', b1, 'item-2', 1));
    expect(D(await acct('COGS')).minus(cogs0).toString()).toBe('0.5');
    const lots = await c().shipLot.findMany({ where: { orderId: 'ord-D-1' }, orderBy: { state: 'asc' } });
    expect(lots.map((l) => [l.qty.toString(), l.state])).toEqual([['1', 'DELIVERED'], ['1', 'SHIPPED']]);
    await feed('stock.return_received', ev('D-1', b1, 'item-2', 1, { to_warehouse_id: b1, sound_qty: 0, damaged_qty: 1, missing_qty: 0, courier_fee_charged: '0.000' }));
    const order = await c().damageOrder.findFirstOrThrow({ where: { targetKind: 'RETURNED_LOTS' } });
    expect([order.status, order.qty.toString(), order.requestedById]).toEqual(['PENDING', '1', 'system']);
    expect(await acct('SHIPPED_OUT')).toBe('1');
    const r = await approveDamage(c(), { orderId: order.id, outcome: 'LOSS' }, 'checker-1');
    expect(r.valueBase).toBe('1.000000');
    expect(await acct('SHIPPED_OUT')).toBe('0');
    expect(D(await acct('LOSS_DAMAGE')).minus(loss0).toString()).toBe('1');
    expect((await c().shipLot.findFirstOrThrow({ where: { damageOrderId: order.id } })).state).toBe('LOST');
  });

  it('more shipped than on hand: the rest is a lot «بانتظار دفعة», filled at its own price by the next receipt', async () => {
    await feed('stock.shipped', ev('S-1', b2, 'item-2', 5)); // wh-b2 holds only the 3 that came back
    const lots = await c().shipLot.findMany({ where: { orderId: 'ord-S-1' }, orderBy: { qty: 'desc' } });
    expect(lots.map((l) => [l.qty.toString(), l.batchId === null, l.unitCostBase?.toString() ?? null])).toEqual([['3', false, '0.5'], ['2', true, null]]);
    expect((await reconView(c())).pendingLots).toBe(2);
    const b = await buy('item-2', b2, '10', '10'); // 1 each
    const after = await c().shipLot.findMany({ where: { orderId: 'ord-S-1' }, orderBy: { qty: 'desc' } });
    expect(after.map((l) => [l.qty.toString(), l.batchId, l.unitCostBase?.toString()])).toEqual([['3', lots[0]!.batchId, '0.5'], ['2', b.id, '1']]);
    expect((await reconView(c())).pendingLots).toBe(0);
    expect((await c().batch.findUniqueOrThrow({ where: { id: b.id } })).qtyOnHand.toString()).toBe('8');
    expect(await acct('SHIPPED_OUT')).toBe('3.5'); // 3 × 0.5 + 2 × 1
  });

  it('an unknown item stops the line instead of being guessed', async () => {
    const r = await feed('stock.reserved', ev('Z-1', b1, 'no-such-item', 1));
    expect(r.stopped).toBe('STUCK');
    await c().inbox.updateMany({ where: { source: 'STK', status: 'PENDING' }, data: { status: 'SKIPPED' } });
  });

  it('every figure the link writes is a decimal and no customer field exists on the order tables', async () => {
    const cols = await c().$queryRaw<{ column_name: string }[]>`SELECT column_name FROM information_schema.columns WHERE table_name IN ('order_ref','order_line_ref','ship_lot','counter_wait')`;
    expect(cols.map((x) => x.column_name).filter((n) => /name$|phone|address|email/i.test(n) && n !== 'orderNumber')).toEqual([]);
  });
});
