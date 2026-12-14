import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { ledgerIsBalanced } from '@/core/ledger/balance';
import { addVariant, createItem } from '@/core/items/items';
import { D } from '@/core/money/decimal';
import { setManualRate, todayOf } from '@/core/rates/rates';
import { createWallet } from '@/core/wallets/wallets';
import { addCost } from '@/core/stock/add-cost';
import { batchesOfItem, stockFigures } from '@/core/stock/figures';
import { issueFifo } from '@/core/stock/issue';
import { listMoves } from '@/core/stock/moves';
import { correctPrice, priceBatch, totalOf } from '@/core/stock/pricing';
import { receiveBatch } from '@/core/stock/receive';
import { hasDb, makeDb } from '../helpers/tempdb';

vi.stubEnv('ENCRYPTION_KEY', 'ab'.repeat(32));

describe.runIf(hasDb)('batches: receive, FIFO, add-cost, price corrections (real Postgres)', () => {
  let h: NonNullable<Awaited<ReturnType<typeof makeDb>>>;
  let today = '';
  let wh = '', usd = '', jod = '', freight = '', goods = '', country = '';
  const c = () => h.client;
  const user = 'test-user';
  const refuse = async (p: Promise<unknown>, part: string) => {
    const e = await p.then(() => null, (x: unknown) => x as Error);
    expect(e, `expected a refusal containing «${part}»`).not.toBeNull();
    expect(String(e!.message)).toContain(part);
  };
  const mkItem = async (name: string, kind = 'MATERIAL') => (await createItem(c(), { name, kind: kind as 'MATERIAL' }, user)).id;
  const line = (amount: string, walletId = usd, costTypeId = goods, commission?: string) => ({ costTypeId, amount, walletId, commission });
  const receive = (itemId: string, qty: string, lines: ReturnType<typeof line>[], over: Record<string, unknown> = {}) =>
    receiveBatch(c(), { itemId, warehouseId: wh, day: today, qty, costLines: lines, proofNote: 'بدون صورة — الفاتورة ورقية', ...over }, user);

  beforeAll(async () => {
    h = (await makeDb())!;
    today = await todayOf(c());
    country = (await c().country.create({ data: { code: 'XS', name: 'بلد المخزون', currencyCode: 'USD', minorUnit: 2, timezone: 'UTC' } })).id;
    wh = (await c().warehouse.create({ data: { countryId: country, name: 'مخزن الدفعات' } })).id;
    await setManualRate(c(), { day: today, code: 'JOD', rate: '1.41', userId: null });
    usd = (await createWallet(c(), { name: 'دولار الدفعات', currencyCode: 'USD', kind: 'BANK', countryId: country, storeIds: [] }, user)).id;
    jod = (await createWallet(c(), { name: 'دينار الدفعات', currencyCode: 'JOD', kind: 'BANK', countryId: country, storeIds: [] }, user)).id;
    goods = (await c().costType.create({ data: { name: 'بضاعة تجريبية', sortOrder: 90 } })).id;
    freight = (await c().costType.create({ data: { name: 'شحن تجريبي', sortOrder: 91 } })).id;
  }, 60_000);
  afterAll(async () => h?.drop());

  it('two purchases of the same item stay two batches; FIFO takes the older one first, each at its own price', async () => {
    const item = await mkItem('قطّارات');
    const a = await receive(item, '1000', [line('100')]);
    const b = await receive(item, '500', [line('75')], { day: today });
    expect(a.number).not.toBe(b.number);
    const list = await batchesOfItem(c(), item, { withCost: true });
    expect(list.map((x) => x.number)).toEqual([a.number, b.number]);
    expect(list.map((x) => x.unitCost)).toEqual(['0.100000', '0.150000']);
    expect(list.map((x) => x.isNext)).toEqual([true, false]);
    const out = await issueFifo(c(), { warehouseId: wh, itemId: item, qty: '1100', type: 'PULL', docType: 'TEST', docId: 't1', key: 'fifo-1', userId: user });
    expect(out.pieces.map((p) => [p.batchNumber, p.qty.toString()])).toEqual([[a.number, '1000'], [b.number, '100']]);
    expect(out.pieces.map((p) => p.valueBase.toString())).toEqual(['100', '15']);
    const after = await batchesOfItem(c(), item, { withCost: true, includeClosed: true });
    expect(after.map((x) => [x.qtyOnHand, x.status])).toEqual([['0.000', 'CLOSED'], ['400.000', 'OPEN']]);
    expect(after[1]!.valueBase).toBe('60.000000');
    // the same key twice takes nothing the second time
    const again = await issueFifo(c(), { warehouseId: wh, itemId: item, qty: '1100', type: 'PULL', docType: 'TEST', docId: 't1', key: 'fifo-1', userId: user });
    expect(again.replayed).toBe(true);
    await refuse(issueFifo(c(), { warehouseId: wh, itemId: item, qty: '401', type: 'PULL', docType: 'TEST', docId: 't2', key: 'fifo-2', userId: user }), 'المتوفر 400');
    expect((await ledgerIsBalanced(c())).ok).toBe(true);
  });

  it('variants that do not sum to the batch are refused with the sentence of 02 §4.4', async () => {
    const item = await createItem(c(), { name: 'قميص بألوان', kind: 'PRODUCT', hasVariants: true } as never, user);
    const v = await Promise.all(['أحمر', 'أزرق', 'أخضر'].map((l) => addVariant(c(), item.id, l, [l], user)));
    await refuse(receive(item.id, '10', [line('50')], { variants: [{ itemVariantId: v[0]!.id, qty: '4' }, { itemVariantId: v[1]!.id, qty: '3' }, { itemVariantId: v[2]!.id, qty: '2' }] }), 'المجموع 9 والدفعة 10 — الفرق 1');
    const ok = await receive(item.id, '10', [line('50')], { variants: [{ itemVariantId: v[0]!.id, qty: '4' }, { itemVariantId: v[1]!.id, qty: '3' }, { itemVariantId: v[2]!.id, qty: '3' }] });
    const rows = await c().batchVariantQty.findMany({ where: { batchId: ok.id } });
    expect(rows).toHaveLength(3);
    const figs = await stockFigures(c(), { itemId: item.id, withCost: true });
    expect(figs.map((f) => f.onHand).sort()).toEqual(['3.000', '3.000', '4.000']);
    const moves = await listMoves(c(), { itemId: item.id, withCost: true, take: 20 });
    expect(moves.rows).toHaveLength(3);
    // each variant has its own FIFO line: take 2 of the red
    await issueFifo(c(), { warehouseId: wh, itemId: item.id, itemVariantId: v[0]!.id, qty: '2', type: 'PULL', docType: 'TEST', docId: 'v1', key: 'v-1', userId: user });
    expect((await c().batchVariantQty.findFirstOrThrow({ where: { batchId: ok.id, itemVariantId: v[0]!.id } })).qtyOnHand.toString()).toBe('2');
    await refuse(issueFifo(c(), { warehouseId: wh, itemId: item.id, qty: '1', type: 'PULL', docType: 'TEST', docId: 'v2', key: 'v-2', userId: user }), 'اللون');
  });

  it('a JOD line on a USD base uses the day’s rate and freezes it; the commission is inside the unit cost', async () => {
    const item = await mkItem('عبوات بالدينار');
    const b = await receive(item, '100', [line('100', jod, goods, '10')]);
    const row = await c().batchCostLine.findFirstOrThrow({ where: { batchId: b.id } });
    expect(row.currencyCode).toBe('JOD');
    expect(row.rate!.toString()).toBe('1.41');
    expect(row.amountBase!.toString()).toBe('141');
    expect(row.commissionBase?.toString()).toBe('14.1');
    expect((await c().batch.findUniqueOrThrow({ where: { id: b.id } })).valueBase.toString()).toBe('155.1');
    const [one] = await batchesOfItem(c(), item, { withCost: true });
    expect(one!.unitCost).toBe('1.551000');
    // the rate moves later: nothing already posted changes
    await setManualRate(c(), { day: today, code: 'JOD', rate: '1.50', userId: null }).catch(() => undefined);
    expect((await c().batchCostLine.findFirstOrThrow({ where: { batchId: b.id } })).amountBase!.toString()).toBe('141');
    await setManualRate(c(), { day: today, code: 'JOD', rate: '1.41', userId: null }).catch(() => undefined);
  });

  it('a later cost spreads over the units LEFT: 10 in, 4 gone, +3.000 → the 6 left rise 0.500 each', async () => {
    const item = await mkItem('عبوات للشحن');
    const b = await receive(item, '10', [line('10')]); // 1.000 each
    await issueFifo(c(), { warehouseId: wh, itemId: item, qty: '4', type: 'PULL', docType: 'TEST', docId: 'a1', key: 'ac-1', userId: user });
    const r = await addCost(c(), { batchId: b.id, line: line('3', usd, freight), day: today }, user);
    expect(r.appliesTo).toBe('REMAINING_UNITS');
    expect(r.unitCost).toBe('1.500000');
    expect(r.valueBase).toBe('9.000000');
    // the 4 that left kept 1.000 each
    const out = await c().stockMove.findMany({ where: { batchId: b.id, type: 'PULL' } });
    expect(out.map((m) => m.valueBase.toString())).toEqual(['-4']);
    // a cost added while every unit is still there goes over all of them
    const item2 = await mkItem('عبوات كاملة');
    const b2 = await receive(item2, '10', [line('10')]);
    expect((await addCost(c(), { batchId: b2.id, line: line('5', usd, freight), day: today }, user)).appliesTo).toBe('ALL_UNITS');
  });

  it('add-cost on an empty batch is refused: «سجّلها مصروف»', async () => {
    const item = await mkItem('عبوات فاضية');
    const b = await receive(item, '5', [line('5')]);
    await issueFifo(c(), { warehouseId: wh, itemId: item, qty: '5', type: 'PULL', docType: 'TEST', docId: 'e1', key: 'e-1', userId: user });
    await refuse(addCost(c(), { batchId: b.id, line: line('2', usd, freight), day: today }, user), 'سجّلها مصروف');
  });

  it('a receipt with neither a photo nor a written reason is refused', async () => {
    const item = await mkItem('بلا إثبات');
    await refuse(receive(item, '5', [line('5')], { proofNote: '' }), 'صورة');
    await refuse(receive(item, '5', [line('5')], { proofNote: 'ا' }), 'صورة');
  });

  it('«بدون سعر»: outside every cost figure until priced once; a second first price is refused; then numbered corrections', async () => {
    const item = await mkItem('بدون سعر');
    await refuse(receive(item, '10', []), 'بدون سعر');
    const b = await receive(item, '10', [], { noPrice: true });
    expect(b.costPending).toBe(true);
    const [row] = await stockFigures(c(), { itemId: item, withCost: true });
    expect(row!.onHand).toBe('10.000');
    expect(row!.valueBase).toBe('0.000000');
    expect(row!.unitCost).toBeNull();
    expect(row!.pendingQty).toBe('10.000');
    await refuse(addCost(c(), { batchId: b.id, line: line('2', usd, freight), day: today }, user), 'بدون سعر');
    await refuse(correctPrice(c(), { batchId: b.id, walletId: usd, amount: '1', reason: 'x', day: today }, user), 'بدون سعر');
    // 3 of the 10 leave before the price is known
    await issueFifo(c(), { warehouseId: wh, itemId: item, qty: '3', type: 'PULL', docType: 'TEST', docId: 'p1', key: 'p-1', userId: user });
    const priced = await priceBatch(c(), { batchId: b.id, lines: [line('20')], day: today }, user);
    // the 3 gone took their share (6.000) as a price difference; the 7 left carry 14.000
    expect(priced.total).toBe('20.000000');
    expect(priced.valueBase).toBe('14.000000');
    await refuse(priceBatch(c(), { batchId: b.id, lines: [line('20')], day: today }, user), 'السعر');
    const diff = await c().journalLine.findMany({ where: { account: 'EXPENSE', batchId: b.id } });
    expect(diff.reduce((s, l) => s.plus(D(l.amountBase!)), D('0')).toString()).toBe('6');
    // a correction: +7.000 (cost more), 7 of 10 left → 4.9 to what's left and 2.1 as a difference
    const fix = await correctPrice(c(), { batchId: b.id, walletId: usd, amount: '7', reason: 'فاتورة الشحن وصلت', day: today }, user);
    expect(fix.seq).toBe(2);
    expect((await totalOf(c(), b.id)).toString()).toBe('27');
    expect((await c().batch.findUniqueOrThrow({ where: { id: b.id } })).valueBase.toString()).toBe('18.9');
    await refuse(correctPrice(c(), { batchId: b.id, walletId: usd, amount: '1', reason: '  ', day: today }, user), 'سبب');
    const seqs = await c().batchPriceCorrection.findMany({ where: { batchId: b.id }, orderBy: { seq: 'asc' } });
    expect(seqs.map((s) => [s.seq, s.reason])).toEqual([[1, 'السعر الأول'], [2, 'فاتورة الشحن وصلت']]);
    // a correction that would push the batch below zero is refused
    await refuse(correctPrice(c(), { batchId: b.id, walletId: usd, amount: '-500', reason: 'خطأ', day: today }, user), '');
    expect((await ledgerIsBalanced(c())).ok).toBe(true);
  });

  it('the database itself refuses to edit or delete a stock move, a batch receipt or a price correction', async () => {
    const item = await mkItem('محمي');
    const b = await receive(item, '5', [line('5')]);
    await priceBatch(c(), { batchId: b.id, lines: [line('1')], day: today }, user).catch(() => undefined);
    const move = await c().stockMove.findFirstOrThrow({ where: { batchId: b.id } });
    await expect(c().stockMove.update({ where: { id: move.id }, data: { qty: '99' } })).rejects.toThrow();
    await expect(c().stockMove.delete({ where: { id: move.id } })).rejects.toThrow();
    await expect(c().batch.update({ where: { id: b.id }, data: { qtyIn: '99' } })).rejects.toThrow();
    await expect(c().batch.update({ where: { id: b.id }, data: { itemId: 'x' } })).rejects.toThrow();
    await expect(c().batch.delete({ where: { id: b.id } })).rejects.toThrow();
    await expect(c().batchCostLine.deleteMany({ where: { batchId: b.id } })).rejects.toThrow();
    // what moves is allowed: the quantity left
    await expect(c().batch.update({ where: { id: b.id }, data: { qtyOnHand: '4' } })).resolves.toBeTruthy();
    await expect(c().batch.update({ where: { id: b.id }, data: { qtyOnHand: '6' } })).rejects.toThrow(); // more than came in
    const corr = await c().batchPriceCorrection.findFirst({ where: { batchId: b.id } });
    if (corr) await expect(c().batchPriceCorrection.update({ where: { id: corr.id }, data: { reason: 'x' } })).rejects.toThrow();
  });

  it('cost is a key: without it the unit cost and the value are cut on the server', async () => {
    const item = await mkItem('سري الكلفة');
    await receive(item, '10', [line('50')]);
    const [open] = await batchesOfItem(c(), item, { withCost: false });
    expect(open!.unitCost).toBeNull();
    expect(open!.valueBase).toBeNull();
    expect(open!.costLines).toBeNull();
    expect(open!.qtyOnHand).toBe('10.000');
    const [fig] = await stockFigures(c(), { itemId: item, withCost: false });
    expect(fig!.valueBase).toBeNull();
    expect(fig!.unitCost).toBeNull();
    const m = await listMoves(c(), { itemId: item, withCost: false, take: 10 });
    expect(m.rows.every((r) => r.valueBase === null)).toBe(true);
  });

  it('one entry per cost line, every one balanced, the wallet paid', async () => {
    const item = await mkItem('قيود الدفعة');
    const b = await receive(item, '10', [line('10'), line('4', usd, freight)]);
    const entries = await c().journalEntry.findMany({ where: { docType: 'BATCH', docId: b.id } });
    expect(entries).toHaveLength(2);
    expect((await ledgerIsBalanced(c())).ok).toBe(true);
  });
});
