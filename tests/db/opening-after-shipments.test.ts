import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { approveSheet, setUnitCosts } from '@/core/counts/approve';
import { openSheet } from '@/core/counts/open';
import { submitSheet } from '@/core/counts/submit';
import { sheetForApprover, sheetForCounter } from '@/core/counts/view';
import { addCountItem, writeCounts } from '@/core/counts/write';
import { createItem } from '@/core/items/items';
import { ledgerIsBalanced } from '@/core/ledger/balance';
import { registerLinkHandlers } from '@/core/links/handlers';
import { processInbox, receive } from '@/core/links/inbox';
import { D } from '@/core/money/decimal';
import { todayOf } from '@/core/rates/rates';
import { receiveBatch } from '@/core/stock/receive';
import { reconView } from '@/core/stock/reconcile';
import { hasDb, makeDb } from '../helpers/tempdb';

vi.stubEnv('ENCRYPTION_KEY', 'ab'.repeat(32));

/**
 * The link may run for days before a warehouse is counted («مراقبة»). What left the shelf before the opening count is not in the count, so nothing may take it
 * out of the counted goods afterwards: not the opening itself, not the next purchase, not its delivery. What comes back after the count is goods arriving.
 */
describe.runIf(hasDb)('the opening count and the parcels that left before it (real Postgres)', () => {
  let h: NonNullable<Awaited<ReturnType<typeof makeDb>>>;
  let country = '', goods = '', n = 0, seq = 0;
  const c = () => h.client;
  const counter = 'test-counter', approver = 'test-approver';

  const feed = async (type: string, data: Record<string, unknown>) => {
    seq++;
    await receive(c(), 'OPN', [{ seq, type, key: `opn:${type}:${seq}`, data }]);
    const r = await processInbox(c(), 'OPN');
    expect(r.stopped).toBe('NOTHING');
  };
  const ev = (order: string, wh: string, item: string, qty: number, extra: Record<string, unknown> = {}) => ({
    order_id: `o-${order}`, order_number: order, store_id: 'st-o', order_item_id: `oi-${order}`, warehouse_id: wh, item_key: item, variant_key: '', qty, counter_seq: seq + 1, ...extra,
  });
  const back = (to: string, sound: number, damaged = 0) => ({ to_warehouse_id: to, sound_qty: sound, damaged_qty: damaged, missing_qty: 0, courier_fee_charged: '0.000' });
  const place = async () => {
    n++;
    const wh = (await c().warehouse.create({ data: { countryId: country, name: `مخزن قبل الجرد ${n}` } })).id;
    const item = (await createItem(c(), { name: `صنف قبل الجرد ${n}`, kind: 'PRODUCT' } as never, counter)).id;
    return { wh, item };
  };
  const onHand = async (wh: string, item: string) => D((await c().batch.aggregate({ where: { warehouseId: wh, itemId: item }, _sum: { qtyOnHand: true } }))._sum.qtyOnHand ?? '0').toString();
  const count = async (wh: string, item: string, qty: string) => {
    const { id } = await openSheet(c(), { warehouseId: wh, mode: 'OPENING' }, counter);
    await addCountItem(c(), { sheetId: id, itemId: item }, counter);
    const line = (await c().countLine.findFirstOrThrow({ where: { sheetId: id } })).id;
    expect((await sheetForCounter(c(), id))).toBeTruthy();
    await writeCounts(c(), { sheetId: id, entries: [{ lineId: line, counted: qty }] }, counter);
    await submitSheet(c(), id, counter);
    return { id, line };
  };
  const approve = async (s: { id: string; line: string }) => {
    expect(await sheetForApprover(c(), s.id, { withCost: true, userId: approver })).toBeTruthy();
    await setUnitCosts(c(), { sheetId: s.id, costs: [{ lineId: s.line, unitCost: '2' }] }, approver);
    await approveSheet(c(), s.id, approver);
  };
  const opening = async (wh: string, item: string, qty: string) => approve(await count(wh, item, qty));
  const buyOpening = async (wh: string, item: string, qty: string) =>
    receiveBatch(c(), { itemId: item, warehouseId: wh, day: await todayOf(c()), qty, costLines: [{ costTypeId: goods, amount: '20', walletId: '' }], opening: true, proofNote: 'بدون صورة — جرد ورقي قديم' }, counter);

  beforeAll(async () => {
    h = (await makeDb())!;
    registerLinkHandlers();
    country = (await c().country.create({ data: { code: 'XP', name: 'بلد قبل الجرد', currencyCode: 'USD', minorUnit: 2, timezone: 'UTC' } })).id;
    goods = (await c().costType.create({ data: { name: 'بضاعة قبل الجرد', sortOrder: 90 } })).id;
  }, 60_000);
  afterAll(async () => h?.drop());

  it('parcels on the road and delivered before the count take nothing from it, nor from the next receipt', async () => {
    const { wh, item } = await place();
    await feed('stock.shipped', ev('A-1', wh, item, 3));
    await feed('stock.shipped', ev('A-2', wh, item, 2));
    await feed('stock.delivered', ev('A-2', wh, item, 2));
    await opening(wh, item, '10');
    expect(await onHand(wh, item)).toBe('10');
    expect((await reconView(c())).pendingLots).toBe(0); // they wait for no batch
    await feed('stock.delivered', ev('A-1', wh, item, 1)); // part of it arrives after the count
    await buyOpening(wh, item, '5');
    expect(await onHand(wh, item)).toBe('15');
    // a parcel that leaves after the count takes its units as always
    await feed('stock.shipped', ev('A-3', wh, item, 4));
    expect(await onHand(wh, item)).toBe('11');
    expect((await ledgerIsBalanced(c())).ok).toBe(true);
  });

  it('an item counted as zero is opened too: its earlier parcels take nothing from the first purchase', async () => {
    const { wh, item } = await place();
    await feed('stock.shipped', ev('B-1', wh, item, 3));
    const s = await count(wh, item, '0');
    await approveSheet(c(), s.id, approver);
    await buyOpening(wh, item, '10');
    expect(await onHand(wh, item)).toBe('10');
  });

  it('«رصيد افتتاحي» on a receipt is an opening as well', async () => {
    const { wh, item } = await place();
    await feed('stock.shipped', ev('C-1', wh, item, 3));
    await buyOpening(wh, item, '10');
    expect(await onHand(wh, item)).toBe('10');
  });

  it('an order the link never saw leave: its delivery or its loss after the count takes nothing, its sound return adds', async () => {
    const { wh, item } = await place();
    await opening(wh, item, '10');
    await feed('stock.delivered', ev('D-1', wh, item, 2));
    expect(await onHand(wh, item)).toBe('10');
    await feed('stock.return_received', ev('D-2', wh, item, 3, back(wh, 2, 1)));
    expect(await onHand(wh, item)).toBe('12');
    // an order seen being held, handed over with no waybill, still leaves the shelf on delivery
    await feed('stock.reserved', ev('D-3', wh, item, 1));
    await feed('stock.delivered', ev('D-3', wh, item, 1));
    expect(await onHand(wh, item)).toBe('11');
  });

  it('what came back before the count is in the count; what comes back after it is added, with no price of its own', async () => {
    const { wh, item } = await place();
    const damages = await c().damageOrder.count();
    await feed('stock.shipped', ev('E-1', wh, item, 2));
    await feed('stock.return_received', ev('E-1', wh, item, 2, back(wh, 1, 1)));
    expect(await onHand(wh, item)).toBe('0'); // no goods appear before the count
    expect(await c().damageOrder.count()).toBe(damages); // and nobody is asked about goods the books never held
    await feed('stock.shipped', ev('E-2', wh, item, 2));
    await feed('stock.shipped', ev('E-3', wh, item, 3));
    await opening(wh, item, '10');
    await feed('stock.return_received', ev('E-2', wh, item, 2, back(wh, 2)));
    expect(await onHand(wh, item)).toBe('12');
    await feed('stock.unshipped', ev('E-3', wh, item, 3)); // back off the trolley
    expect(await onHand(wh, item)).toBe('15');
    const came = await c().batch.findMany({ where: { warehouseId: wh, itemId: item, kind: 'RETURN' } });
    expect(came.map((b) => [b.qtyOnHand.toString(), b.valueBase.toString(), b.costPending]).sort()).toEqual([['2', '0', true], ['3', '0', true]]);
    expect((await ledgerIsBalanced(c())).ok).toBe(true);
  });

  it('another item received early does not make the warehouse counted: this item’s return still waits for the count', async () => {
    const { wh, item } = await place();
    const other = (await createItem(c(), { name: 'صنف دخل بكير', kind: 'PRODUCT' } as never, counter)).id;
    await buyOpening(wh, other, '5');
    await feed('stock.shipped', ev('I-1', wh, item, 2));
    await feed('stock.return_received', ev('I-1', wh, item, 2, back(wh, 2)));
    await opening(wh, item, '10');
    expect(await onHand(wh, item)).toBe('10');
  });

  it('between the count and its approval: a parcel that leaves is taken from the counted goods, one that comes back is added', async () => {
    const { wh, item } = await place();
    await feed('stock.shipped', ev('F-1', wh, item, 2));
    await feed('stock.shipped', ev('F-2', wh, item, 2));
    const s = await count(wh, item, '10');
    await feed('stock.shipped', ev('F-3', wh, item, 4));
    await feed('stock.return_received', ev('F-1', wh, item, 2, back(wh, 2)));
    await feed('stock.unshipped', ev('F-2', wh, item, 2));
    await approve(s);
    expect(await onHand(wh, item)).toBe('10'); // 10 − 4 + 2 + 2
  });

  it('an event that reached us before the count but was worked on after it (the line was stuck) changes nothing counted', async () => {
    const { wh, item } = await place();
    await feed('stock.reserved', ev('G-1', wh, item, 3));
    seq++;
    await receive(c(), 'OPN', [{ seq, type: 'stock.shipped', key: `opn:late:${seq}`, data: ev('G-1', wh, item, 3) }]); // stored, not worked on
    await opening(wh, item, '10');
    expect((await processInbox(c(), 'OPN')).stopped).toBe('NOTHING');
    expect(await onHand(wh, item)).toBe('10');
  });

  it('a warehouse with no opening keeps the old rule: the next receipt fills what shipped short', async () => {
    const { wh, item } = await place();
    await feed('stock.shipped', ev('H-1', wh, item, 2));
    expect((await c().shipLot.findFirstOrThrow({ where: { orderId: 'o-H-1' } })).beforeOpening).toBe(false);
    expect((await reconView(c())).pendingLots).toBe(2);
  });
});
