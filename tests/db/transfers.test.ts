import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { addVariant, createItem } from '@/core/items/items';
import { D } from '@/core/money/decimal';
import { todayOf } from '@/core/rates/rates';
import { batchesOfItem } from '@/core/stock/figures';
import { priceBatch } from '@/core/stock/pricing';
import { receiveBatch } from '@/core/stock/receive';
import { cancelTransfer } from '@/core/transfers/cancel';
import { addTransferCost } from '@/core/transfers/cost';
import { createTransfer } from '@/core/transfers/create';
import { receiveTransfer } from '@/core/transfers/receive';
import { sendTransfer } from '@/core/transfers/send';
import { listTransfers, previewTransfer, transferView, transferable } from '@/core/transfers/view';
import { createWallet } from '@/core/wallets/wallets';
import { hasDb, makeDb } from '../helpers/tempdb';

vi.stubEnv('ENCRYPTION_KEY', 'ab'.repeat(32));

describe.runIf(hasDb)('transfers between warehouses: send, count, costs, cancel (real Postgres)', () => {
  let h: NonNullable<Awaited<ReturnType<typeof makeDb>>>;
  let today = '', old = '', older = '';
  let jo = '', sy = '', usd = '', goods = '', road = '';
  const c = () => h.client;
  const user = 'test-user';
  const refuse = async (p: Promise<unknown>, part: string) => {
    const e = await p.then(() => null, (x: unknown) => x as Error);
    expect(e, `expected a refusal containing «${part}»`).not.toBeNull();
    expect(String(e!.message)).toContain(part);
  };
  const day = (back: number) => new Date(Date.now() - back * 86_400_000).toISOString().slice(0, 10);
  const prod = async (name: string, variants = false) => (await createItem(c(), { name, kind: 'PRODUCT', sourcing: 'READY', ...(variants ? { hasVariants: true } : {}) } as never, user)).id;
  const buy = (itemId: string, warehouseId: string, qty: string, amount: string | null, on = today, variants?: { itemVariantId: string; qty: string }[]) =>
    receiveBatch(c(), { itemId, warehouseId, day: on, qty, variants, costLines: amount ? [{ costTypeId: goods, amount, walletId: usd }] : [], noPrice: !amount, proofNote: 'فاتورة ورقية' }, user);
  const acct = async (account: string) => D((await c().journalLine.aggregate({ where: { account }, _sum: { amountBase: true } }))._sum.amountBase ?? '0');
  const capital = async () => (await acct('WALLET')).plus(await acct('STOCK_MATERIALS')).plus(await acct('STOCK_FINISHED')).plus(await acct('TRANSIT')).plus(await acct('WIP'));
  const walletBase = async () => (await acct('WALLET')).toString();
  const mk = (itemId: string, qty: string) => ({ fromWarehouseId: jo, toWarehouseId: sy, lines: [{ itemId, qty }] });

  beforeAll(async () => {
    h = (await makeDb())!;
    today = await todayOf(c());
    old = day(10);
    older = day(20);
    const country = (await c().country.create({ data: { code: 'XT', name: 'بلد النقل', currencyCode: 'USD', minorUnit: 2, timezone: 'UTC' } })).id;
    jo = (await c().warehouse.create({ data: { countryId: country, name: 'مخزن الإرسال' } })).id;
    sy = (await c().warehouse.create({ data: { countryId: country, name: 'مخزن الوصول' } })).id;
    usd = (await createWallet(c(), { name: 'دولار النقل', currencyCode: 'USD', kind: 'BANK', countryId: country, storeIds: [] }, user)).id;
    goods = (await c().costType.create({ data: { name: 'بضاعة', sortOrder: 90 } })).id;
    road = (await c().costType.create({ data: { name: 'شحن بين المخازن', sortOrder: 91 } })).id;
  }, 60_000);
  afterAll(async () => h?.drop());

  it('the plan’s figures: 50 at 0.400 with costs 17.000 arrive at 0.740; what stayed behind keeps 0.400; the destination’s own batch keeps its price; capital never moves', async () => {
    const p = await prod('منتج النقل الأول');
    await buy(p, jo, '80', '32', old); // 80 at 0.4
    await buy(p, sy, '10', '9'); // already there: 10 at 0.9
    const cap = await capital();
    const wallet0 = await walletBase();
    const { id } = await createTransfer(c(), { ...mk(p, '50'), costs: [{ costTypeId: road, amount: '17', walletId: usd }] }, user, { send: true });
    expect((await capital()).toString()).toBe(cap.toString());
    expect(D(await walletBase()).toString()).toBe(D(wallet0).minus(17).toString());
    expect((await acct('TRANSIT')).toString()).toBe('37'); // 20 of goods + 17 of costs, on the road
    const sourceAfter = await batchesOfItem(c(), p, { withCost: true });
    const left = sourceAfter.find((b) => b.warehouseId === jo)!;
    expect([left.qtyOnHand, left.unitCost]).toEqual(['30.000', '0.400000']);
    const t = await c().transfer.findUniqueOrThrow({ where: { id }, include: { lines: true } });
    expect(t.status).toBe('SENT');
    expect(t.lines[0]!.valueOutBase!.toString()).toBe('20');

    const r = await receiveTransfer(c(), { transferId: id, counts: [{ lineId: t.lines[0]!.id, qty: '50' }] }, user);
    expect(r.status).toBe('RECEIVED');
    expect((await acct('TRANSIT')).toString()).toBe('0');
    expect((await capital()).toString()).toBe(cap.toString());
    const all = await batchesOfItem(c(), p, { withCost: true });
    const there = all.filter((b) => b.warehouseId === sy);
    expect(there.map((b) => [b.kind, b.qtyOnHand, b.unitCost]).sort()).toEqual([['PURCHASE', '10.000', '0.900000'], ['TRANSFER_IN', '50.000', '0.740000']]);
    const arrival = await c().batch.findFirstOrThrow({ where: { warehouseId: sy, kind: 'TRANSFER_IN', itemId: p } });
    const source = await c().batch.findFirstOrThrow({ where: { warehouseId: jo, itemId: p } });
    expect(arrival.fifoAt.toISOString()).toBe(source.fifoAt.toISOString()); // moving never makes goods new
    expect(arrival.sourceBatchId).toBe(source.id);
    const line = await c().transferLine.findFirstOrThrow({ where: { transferId: id } });
    expect([line.unitCostInBase!.toString(), line.fromBefore!.toString(), line.toBefore!.toString()]).toEqual(['0.74', '80', '10']);
    const moves = await c().stockMove.findMany({ where: { docType: 'TRANSFER', docId: id }, orderBy: { seq: 'asc' } });
    expect(moves.map((m) => [m.type, m.qty.toString(), m.valueBase.toString()])).toEqual([['TRANSFER_OUT', '-50', '-20'], ['TRANSFER_IN', '50', '37']]);
  });

  it('two lots go oldest first and arrive as two batches, each at its own price — nothing blends; the costs follow the pieces', async () => {
    const p = await prod('منتج الدفعتين');
    await buy(p, jo, '10', '3', older); // 0.3
    await buy(p, jo, '10', '5', old); // 0.5
    const { id } = await createTransfer(c(), { ...mk(p, '15'), costs: [{ costTypeId: road, amount: '3', walletId: usd }] }, user, { send: true });
    const lots = await c().transferLot.findMany({ where: { transferId: id }, orderBy: { fifoAt: 'asc' } });
    expect(lots.map((l) => [l.qty.toString(), l.valueBase.toString()])).toEqual([['10', '3'], ['5', '2.5']]);
    const line = await c().transferLine.findFirstOrThrow({ where: { transferId: id } });
    await receiveTransfer(c(), { transferId: id, counts: [{ lineId: line.id, qty: '15' }] }, user);
    const arrivals = await c().batch.findMany({ where: { warehouseId: sy, kind: 'TRANSFER_IN', itemId: p }, orderBy: { fifoAt: 'asc' } });
    // costs 3 over 15 pieces = 0.2 each: 10 → 3 + 2 = 5, 5 → 2.5 + 1 = 3.5
    expect(arrivals.map((b) => [b.qtyOnHand.toString(), b.valueBase.toString(), b.fifoAt.toISOString().slice(0, 10)])).toEqual([['10', '5', older], ['5', '3.5', old]]);
    const left = await c().batch.findFirstOrThrow({ where: { warehouseId: jo, itemId: p, qtyOnHand: { gt: 0 } } });
    expect([left.qtyOnHand.toString(), left.valueBase.toString()]).toEqual(['5', '2.5']);
  });

  it('received 48 of 50: the line keeps both numbers, the cost lands on the 48, the value of the 2 missing stays on the road; more than was sent is refused', async () => {
    const p = await prod('منتج الفرق');
    await buy(p, jo, '50', '20', old);
    const { id } = await createTransfer(c(), { ...mk(p, '50'), costs: [{ costTypeId: road, amount: '17', walletId: usd }] }, user, { send: true });
    const line = await c().transferLine.findFirstOrThrow({ where: { transferId: id } });
    await refuse(receiveTransfer(c(), { transferId: id, counts: [{ lineId: line.id, qty: '51' }] }, user), 'أكثر من اللي انبعت');
    await refuse(receiveTransfer(c(), { transferId: id, counts: [] }, user), 'اكتب كم عدّيت');
    const r = await receiveTransfer(c(), { transferId: id, counts: [{ lineId: line.id, qty: '48' }] }, user);
    expect(r.status).toBe('RECEIVED_WITH_DIFFERENCE');
    const l = await c().transferLine.findFirstOrThrow({ where: { transferId: id } });
    expect([l.qtySent.toString(), l.qtyReceived!.toString()]).toEqual(['50', '48']);
    // 48 × 0.4 = 19.2 + 17 = 36.2 → 0.754167 each; 2 × 0.4 = 0.8 stays in TRANSIT
    const arrival = await c().batch.findFirstOrThrow({ where: { warehouseId: sy, kind: 'TRANSFER_IN', itemId: p } });
    expect([arrival.qtyOnHand.toString(), arrival.valueBase.toString()]).toEqual(['48', '36.2']);
    expect(l.unitCostInBase!.toString()).toBe('0.754167');
    const transit = await c().journalLine.aggregate({ where: { account: 'TRANSIT', transferId: id }, _sum: { amountBase: true } });
    expect(D(transit._sum.amountBase ?? '0').toString()).toBe('0.8');
    await refuse(receiveTransfer(c(), { transferId: id, counts: [{ lineId: line.id, qty: '48' }] }, user), 'مو بالطريق');
  });

  it('a cost typed with the receiving, or added on the road, lands on the arrived units too; after the receiving it belongs to the batch', async () => {
    const p = await prod('منتج كلف الطريق');
    await buy(p, jo, '10', '4', old); // 0.4
    const { id } = await createTransfer(c(), mk(p, '10'), user, { send: true });
    await addTransferCost(c(), { transferId: id, line: { costTypeId: road, amount: '2', walletId: usd, commission: '0.5' } }, user);
    const line = await c().transferLine.findFirstOrThrow({ where: { transferId: id } });
    await receiveTransfer(c(), { transferId: id, counts: [{ lineId: line.id, qty: '10' }], costs: [{ costTypeId: road, amount: '1.5', walletId: usd }] }, user);
    const l = await c().transferLine.findFirstOrThrow({ where: { transferId: id } });
    expect(l.unitCostInBase!.toString()).toBe('0.8'); // (4 + 2 + 0.5 + 1.5) ÷ 10
    expect((await c().transferCost.findMany({ where: { transferId: id }, orderBy: { createdAt: 'asc' } })).map((x) => x.phase)).toEqual(['ROAD', 'RECEIVE']);
    await refuse(addTransferCost(c(), { transferId: id, line: { costTypeId: road, amount: '1', walletId: usd } }, user), 'بعد الوصول');
  });

  it('cancel on the road puts the same lots back, gives the wallet its money back, and leaves nothing on the road; a draft pays nothing; a received one cannot be cancelled', async () => {
    const p = await prod('منتج الإلغاء');
    await buy(p, jo, '10', '4', older);
    await buy(p, jo, '10', '8', old);
    const cap = await capital();
    const wallet0 = await walletBase();
    const before = await c().batch.findMany({ where: { itemId: p }, orderBy: { fifoAt: 'asc' }, select: { id: true, qtyOnHand: true, valueBase: true, status: true } });
    const draft = await createTransfer(c(), { ...mk(p, '15'), costs: [{ costTypeId: road, amount: '6', walletId: usd }] }, user, { send: false });
    expect(await walletBase()).toBe(wallet0); // a draft pays nothing and takes nothing
    expect(await c().stockMove.count({ where: { docId: draft.id } })).toBe(0);
    const later = await createTransfer(c(), { ...mk(p, '2'), costs: [{ costTypeId: road, amount: '1', walletId: usd }] }, user, { send: false });
    await sendTransfer(c(), later.id, user); // the draft is sent later: now it takes and pays
    expect(D(await walletBase()).toString()).toBe(D(wallet0).minus(1).toString());
    await refuse(sendTransfer(c(), later.id, user), 'مو مسودة');
    await cancelTransfer(c(), later.id, user);
    expect(await walletBase()).toBe(wallet0);
    await cancelTransfer(c(), draft.id, user);
    expect((await c().transfer.findUniqueOrThrow({ where: { id: draft.id } })).status).toBe('CANCELLED');

    const { id } = await createTransfer(c(), { ...mk(p, '15'), costs: [{ costTypeId: road, amount: '6', walletId: usd }] }, user, { send: true });
    expect((await c().batch.findUniqueOrThrow({ where: { id: before[0]!.id } })).status).toBe('CLOSED');
    const r = await cancelTransfer(c(), id, user);
    expect(r.restored).toBe(2);
    const after = await c().batch.findMany({ where: { itemId: p }, orderBy: { fifoAt: 'asc' }, select: { id: true, qtyOnHand: true, valueBase: true, status: true } });
    expect(after).toEqual(before);
    expect(await walletBase()).toBe(wallet0);
    expect(D((await c().journalLine.aggregate({ where: { account: 'TRANSIT', transferId: id }, _sum: { amountBase: true } }))._sum.amountBase ?? '0').toString()).toBe('0');
    expect((await capital()).toString()).toBe(cap.toString());
    await refuse(cancelTransfer(c(), id, user), 'ما بينلغى');
    await refuse(receiveTransfer(c(), { transferId: id, counts: [] }, user), 'مو بالطريق');

    const ok = await createTransfer(c(), mk(p, '1'), user, { send: true });
    const l = await c().transferLine.findFirstOrThrow({ where: { transferId: ok.id } });
    await receiveTransfer(c(), { transferId: ok.id, counts: [{ lineId: l.id, qty: '1' }] }, user);
    await refuse(cancelTransfer(c(), ok.id, user), 'ما بينلغى');
  });

  it('colours and sizes: each variant is its own line, the arrival batch holds them together, cancelling restores the variant quantities', async () => {
    const p = await prod('منتج بألوان النقل', true);
    const v = await Promise.all(['أحمر', 'أزرق'].map((l) => addVariant(c(), p, l, [l], user)));
    await buy(p, jo, '10', '10', old, [{ itemVariantId: v[0]!.id, qty: '6' }, { itemVariantId: v[1]!.id, qty: '4' }]);
    await refuse(createTransfer(c(), { fromWarehouseId: jo, toWarehouseId: sy, lines: [{ itemId: p, qty: '3' }] }, user, { send: true }), 'اختار اللون');
    const input = { fromWarehouseId: jo, toWarehouseId: sy, lines: [{ itemId: p, itemVariantId: v[0]!.id, qty: '3' }, { itemId: p, itemVariantId: v[1]!.id, qty: '2' }] };
    const a = await createTransfer(c(), input, user, { send: true });
    const src = await c().batch.findFirstOrThrow({ where: { warehouseId: jo, itemId: p }, include: { variants: true } });
    expect([src.qtyOnHand.toString(), src.valueBase.toString()]).toEqual(['5', '5']);
    await cancelTransfer(c(), a.id, user);
    const back = await c().batch.findFirstOrThrow({ where: { warehouseId: jo, itemId: p }, include: { variants: true } });
    expect(back.variants.map((x) => x.qtyOnHand.toString()).sort()).toEqual(['4', '6']);
    const b = await createTransfer(c(), input, user, { send: true });
    const lines = await c().transferLine.findMany({ where: { transferId: b.id } });
    await receiveTransfer(c(), { transferId: b.id, counts: lines.map((l) => ({ lineId: l.id, qty: l.qtySent.toString() })) }, user);
    const arrival = await c().batch.findFirstOrThrow({ where: { warehouseId: sy, itemId: p }, include: { variants: true } });
    expect([arrival.qtyOnHand.toString(), arrival.valueBase.toString()]).toEqual(['5', '5']);
    expect(arrival.variants.map((x) => x.qtyOnHand.toString()).sort()).toEqual(['2', '3']);
  });

  it('refusals: same warehouse, nothing to send, more than there is, a lot with no price yet, the same item twice', async () => {
    const p = await prod('منتج الرفض');
    await buy(p, jo, '5', '5', old);
    await refuse(createTransfer(c(), { fromWarehouseId: jo, toWarehouseId: jo, lines: [{ itemId: p, qty: '1' }] }, user, { send: true }), 'مخزنين مختلفين');
    await refuse(createTransfer(c(), { fromWarehouseId: jo, toWarehouseId: sy, lines: [] }, user, { send: true }), 'أضف صنف');
    await refuse(createTransfer(c(), mk(p, '6'), user, { send: true }), 'المتوفر');
    await refuse(createTransfer(c(), { fromWarehouseId: jo, toWarehouseId: sy, lines: [{ itemId: p, qty: '1' }, { itemId: p, qty: '2' }] }, user, { send: true }), 'انكتب مرتين');
    expect(await c().transfer.count({ where: { lines: { some: { itemId: p } } } })).toBe(0); // a refusal leaves nothing behind
    const np = await prod('منتج بدون سعر النقل');
    const lot = await buy(np, jo, '4', null, old);
    await refuse(createTransfer(c(), mk(np, '2'), user, { send: true }), 'بدون سعر');
    await priceBatch(c(), { batchId: lot.id, lines: [{ costTypeId: goods, amount: '2', walletId: usd }], day: today }, user);
    const ok = await createTransfer(c(), mk(np, '2'), user, { send: true });
    expect(ok.number.startsWith('N-')).toBe(true);
  });

  it('the screens’ readings: blind count for a receiver, cost key cut, the list by tab, the preview card with before and after', async () => {
    const p = await prod('منتج القراءة');
    await buy(p, jo, '20', '8', old);
    const pre = await previewTransfer(c(), { ...mk(p, '10'), costs: [{ costTypeId: road, amount: '2', walletId: usd }], day: today, withCost: true });
    expect(pre.lines[0]).toMatchObject({ qty: '10', unitCostOut: '0.400000', unitCostIn: '0.600000', fromBefore: '20.000', fromAfter: '10.000', toBefore: '0.000', toAfter: '10.000', problem: null });
    expect(pre.costTotal).toBe('2.000000');
    expect((await previewTransfer(c(), { ...mk(p, '10'), day: today, withCost: false })).lines[0]!.unitCostOut).toBeNull();
    expect((await previewTransfer(c(), { ...mk(p, '99'), day: today, withCost: true })).lines[0]!.problem).toContain('المتاح 20');
    const { id } = await createTransfer(c(), { ...mk(p, '10'), costs: [{ costTypeId: road, amount: '2', walletId: usd }] }, user, { send: true });
    const sender = await transferView(c(), id, { withCost: true, canSeeSent: true });
    expect(sender!.lines[0]).toMatchObject({ qtySent: '10.000', unitCostOut: '0.400000', fromBefore: '20.000' });
    expect(sender!.costs!.map((x) => x.typeName)).toEqual(['شحن بين المخازن']);
    const blind = await transferView(c(), id, { withCost: false, canSeeSent: false });
    expect(blind!.lines[0]!.qtySent).toBeNull();
    expect(blind!.lines[0]!.unitCostOut).toBeNull();
    expect(blind!.costs).toBeNull();
    expect(blind!.totalCost).toBeNull();
    const onRoad = await listTransfers(c(), { tab: 'road', canSeeSent: false });
    expect(onRoad.find((r) => r.id === id)).toMatchObject({ status: 'SENT', pieces: null });
    expect((await listTransfers(c(), { tab: 'road', canSeeSent: true })).find((r) => r.id === id)!.pieces).toBe('10.000');
    expect((await listTransfers(c(), { tab: 'old', canSeeSent: true })).some((r) => r.id === id)).toBe(false);
    const things = await transferable(c(), jo);
    expect(things.find((x) => x.itemId === p)).toMatchObject({ name: 'منتج القراءة', available: '10.000' });
  });

  it('written once by the database: what was sent, what was counted, a paid cost, a transfer', async () => {
    const p = await prod('منتج الحارس');
    await buy(p, jo, '5', '5', old);
    const { id } = await createTransfer(c(), { ...mk(p, '5'), costs: [{ costTypeId: road, amount: '1', walletId: usd }] }, user, { send: true });
    const line = await c().transferLine.findFirstOrThrow({ where: { transferId: id } });
    await expect(c().$executeRaw`UPDATE transfer_line SET "qtySent" = 9 WHERE id = ${line.id}`).rejects.toThrow(/written once/);
    await expect(c().$executeRaw`UPDATE transfer_lot SET qty = 9 WHERE "transferId" = ${id}`).rejects.toThrow(/written once/);
    await expect(c().$executeRaw`UPDATE transfer_cost SET "amountBase" = 9 WHERE "transferId" = ${id}`).rejects.toThrow(/written once/);
    await expect(c().$executeRaw`DELETE FROM transfer WHERE id = ${id}`).rejects.toThrow(/never deleted/);
    await expect(c().$executeRaw`UPDATE transfer SET "toWarehouseId" = ${jo} WHERE id = ${id}`).rejects.toThrow(/written once/);
    await receiveTransfer(c(), { transferId: id, counts: [{ lineId: line.id, qty: '5' }] }, user);
    await expect(c().$executeRaw`UPDATE transfer_line SET "qtyReceived" = 1 WHERE id = ${line.id}`).rejects.toThrow(/written once/);
    await expect(c().$executeRaw`UPDATE transfer SET status = 'SENT' WHERE id = ${id}`).rejects.toThrow(/finished transfer/);
  });
});
