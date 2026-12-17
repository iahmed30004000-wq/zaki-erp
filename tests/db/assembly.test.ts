import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { ledgerIsBalanced } from '@/core/ledger/balance';
import { addAssemblyCost, reverseAssemblyCost } from '@/core/assembly/cost';
import { orderFigures } from '@/core/assembly/common';
import { cancelOrder, finishOrder } from '@/core/assembly/finish';
import { pullMaterials, returnPull } from '@/core/assembly/pull';
import { dismissRecipeOffer, recipeOffered, saveAsRecipe } from '@/core/assembly/save-recipe';
import { componentsFor, prefillQty, suggestPieces } from '@/core/assembly/suggest';
import { listOrders, orderView } from '@/core/assembly/view';
import { LedgerError } from '@/core/ledger/errors';
import { post } from '@/core/ledger/post';
import { addVariant, createItem, setComponentUses } from '@/core/items/items';
import { addRecipeVersion, createRecipe, recipesOf } from '@/core/items/recipes';
import { D } from '@/core/money/decimal';
import { setManualRate, todayOf } from '@/core/rates/rates';
import { batchesOfItem } from '@/core/stock/figures';
import { correctPrice, priceBatch } from '@/core/stock/pricing';
import { receiveBatch } from '@/core/stock/receive';
import { balanceOf, createWallet } from '@/core/wallets/wallets';
import { hasDb, makeDb } from '../helpers/tempdb';

vi.stubEnv('ENCRYPTION_KEY', 'ab'.repeat(32));

describe.runIf(hasDb)('assembly orders: pull, cost, «جاهز», recipe, returns (real Postgres)', () => {
  let h: NonNullable<Awaited<ReturnType<typeof makeDb>>>;
  let today = '';
  let wh = '', usd = '', goods = '', extra = '';
  let walletObj: { id: string; currencyCode: string };
  const c = () => h.client;
  const user = 'test-user';
  const refuse = async (p: Promise<unknown>, part: string) => {
    const e = await p.then(() => null, (x: unknown) => x as Error);
    expect(e, `expected a refusal containing «${part}»`).not.toBeNull();
    expect(String(e!.message)).toContain(part);
  };
  const mat = async (name: string) => (await createItem(c(), { name, kind: 'MATERIAL' }, user)).id;
  const prod = async (name: string) => (await createItem(c(), { name, kind: 'PRODUCT', sourcing: 'IN_HOUSE' }, user)).id;
  const line = (amount: string) => ({ costTypeId: goods, amount, walletId: usd });
  const buy = (itemId: string, qty: string, amount: string | null) =>
    receiveBatch(c(), { itemId, warehouseId: wh, day: today, qty, costLines: amount ? [line(amount)] : [], noPrice: !amount, proofNote: 'فاتورة ورقية' }, user);
  const acct = async (account: string) => D((await c().journalLine.aggregate({ where: { account }, _sum: { amountBase: true } }))._sum.amountBase ?? '0');
  const stockTotal = async () => (await acct('STOCK_MATERIALS')).plus(await acct('STOCK_FINISHED')).plus(await acct('WIP'));
  const open = (productItemId: string, plannedQty?: string) => ({ productItemId, warehouseId: wh, plannedQty });

  beforeAll(async () => {
    h = (await makeDb())!;
    today = await todayOf(c());
    const country = (await c().country.create({ data: { code: 'XA', name: 'بلد التجميع', currencyCode: 'USD', minorUnit: 2, timezone: 'UTC' } })).id;
    wh = (await c().warehouse.create({ data: { countryId: country, name: 'مخزن التجميع' } })).id;
    await setManualRate(c(), { day: today, code: 'JOD', rate: '1.41', userId: null });
    walletObj = await createWallet(c(), { name: 'دولار التجميع', currencyCode: 'USD', kind: 'BANK', countryId: country, storeIds: [] }, user);
    usd = walletObj.id;
    goods = (await c().costType.create({ data: { name: 'بضاعة', sortOrder: 90 } })).id;
    extra = (await c().costType.create({ data: { name: 'أجرة تجميع', sortOrder: 91 } })).id;
  }, 60_000);
  afterAll(async () => h?.drop());

  it('the owner’s quality gate: 4 materials 10 each at 0.1 and 5 finished at 0.4 → pull 5 of each → «جاهز» 5; stock value never moves', async () => {
    const mats = await Promise.all(['مادة أ', 'مادة ب', 'مادة ج', 'مادة د'].map(mat));
    const product = await prod('منتج البوابة');
    const before = await stockTotal();
    for (const m of mats) await buy(m, '10', '1'); // 10 at 0.1
    await buy(product, '5', '2'); // 5 finished units at 0.4
    expect((await stockTotal()).minus(before).toString()).toBe('6');
    const first = await pullMaterials(c(), { open: open(product), lines: mats.map((m) => ({ materialItemId: m, qty: '5' })) }, user);
    const order = await c().assemblyOrder.findUniqueOrThrow({ where: { id: first.orderId } });
    expect(order.status).toBe('OPEN');
    expect((await stockTotal()).minus(before).toString()).toBe('6');
    const f = await orderFigures(c(), order.id);
    expect(f.wip.toString()).toBe('2');
    expect((await acct('WIP')).toString()).toBe('2');
    const fin = await finishOrder(c(), { orderId: order.id, pieces: '5', wasteNote: '  قصاصات قماش  ' }, user);
    expect((await c().assemblyOrder.findUniqueOrThrow({ where: { id: order.id } })).wasteNote).toBe('قصاصات قماش'); // trimmed; shown on the order's page
    expect(fin.unitCost).toBe('0.400000');
    expect(fin.valueBase).toBe('2.000000');
    expect((await stockTotal()).minus(before).toString()).toBe('6');
    expect((await acct('WIP')).toString()).toBe('0');
    const batches = await batchesOfItem(c(), product, { withCost: true });
    expect(batches.map((b) => [b.kind, b.qtyOnHand, b.unitCost])).toEqual([['PURCHASE', '5.000', '0.400000'], ['ASSEMBLY', '5.000', '0.400000']]);
    const comps = await c().batchComponent.findMany({ where: { batchId: fin.batchId } });
    expect(comps).toHaveLength(4);
    expect(comps.every((x) => x.qty.toString() === '5' && x.valueBase.toString() === '0.5')).toBe(true);
    expect((await c().assemblyOrder.findUniqueOrThrow({ where: { id: order.id } })).status).toBe('DONE');
    await refuse(finishOrder(c(), { orderId: order.id, pieces: '5' }, user), 'خلص');
  });

  it('the same without the 5 old units: stock value stays 4.000 from receipt to the finished batch', async () => {
    const mats = await Promise.all(['مادة هـ', 'مادة و'].map(mat));
    const product = await prod('منتج بلا قديم');
    const before = await stockTotal();
    for (const m of mats) await buy(m, '10', '2');
    const r = await pullMaterials(c(), { open: open(product), lines: mats.map((m) => ({ materialItemId: m, qty: '10' })) }, user);
    await finishOrder(c(), { orderId: r.orderId, pieces: '8' }, user);
    expect((await stockTotal()).minus(before).toString()).toBe('4');
    const [b] = await batchesOfItem(c(), product, { withCost: true });
    expect(b!.unitCost).toBe('0.500000');
  });

  it('a cost line from a wallet: wallet −1.000, WIP +1.000, capital unchanged; the commission rides with it', async () => {
    const m = await mat('مادة الكلفة');
    const product = await prod('منتج الكلفة');
    await buy(m, '4', '4');
    const r = await pullMaterials(c(), { open: open(product), lines: [{ materialItemId: m, qty: '4' }] }, user);
    const wBefore = D((await balanceOf(c(), walletObj)).toString());
    const cap = (await stockTotal()).plus(wBefore);
    await addAssemblyCost(c(), { orderId: r.orderId, line: { ...line('1'), costTypeId: extra, commission: '0.5' }, day: today }, user);
    const wAfter = D((await balanceOf(c(), walletObj)).toString());
    expect(wAfter.minus(wBefore).toString()).toBe('-1.5');
    expect((await orderFigures(c(), r.orderId)).wip.toString()).toBe('5.5');
    expect((await stockTotal()).plus(wAfter).toString()).toBe(cap.toString());
    const fin = await finishOrder(c(), { orderId: r.orderId, pieces: '11' }, user);
    expect(fin.unitCost).toBe('0.500000');
  });

  it('finish(0) is refused; a quantity above the available is refused «المتاح {x} بس» and nothing of the press is saved', async () => {
    const m = await mat('مادة نقص');
    const product = await prod('منتج النقص');
    await buy(m, '10', '1');
    const before = await c().assemblyOrder.count();
    await refuse(pullMaterials(c(), { open: open(product), lines: [{ materialItemId: m, qty: '11' }] }, user), 'المتاح 10 بس');
    expect(await c().assemblyOrder.count()).toBe(before); // leaving before the first pull saves no order
    const r = await pullMaterials(c(), { open: open(product), lines: [{ materialItemId: m, qty: '4' }] }, user);
    await refuse(finishOrder(c(), { orderId: r.orderId, pieces: '0' }, user), 'أكبر من صفر');
    await refuse(pullMaterials(c(), { orderId: r.orderId, lines: [{ materialItemId: m, qty: '7' }] }, user), 'المتاح 6 بس');
    // an order with nothing in it cannot finish
    const empty = await c().assemblyOrder.create({ data: { number: 'A-EMPTY', productItemId: product, warehouseId: wh, openedById: user } });
    await refuse(finishOrder(c(), { orderId: empty.id, pieces: '3' }, user), 'ما انسحب شي');
  });

  it('«رجّع» restores the same lots at the value they left with — a whole pull, and one line', async () => {
    const a = await mat('مادة لوت'), b = await mat('مادة لوت ثانية');
    const product = await prod('منتج الرجوع');
    const l1 = await buy(a, '10', '1'); // 0.1
    const l2 = await buy(a, '10', '2'); // 0.2
    await buy(b, '5', '5');
    const r = await pullMaterials(c(), { open: open(product), lines: [{ materialItemId: a, qty: '15' }, { materialItemId: b, qty: '2' }] }, user);
    let lots = await batchesOfItem(c(), a, { withCost: true, includeClosed: true });
    expect(lots.map((x) => [x.number, x.qtyOnHand, x.status])).toEqual([[l1.number, '0.000', 'CLOSED'], [l2.number, '5.000', 'OPEN']]);
    expect((await orderFigures(c(), r.orderId)).wip.toString()).toBe('4'); // 10×0.1 + 5×0.2 + 2×1
    // one line: only b comes back
    await returnPull(c(), { orderId: r.orderId, pullNo: 1, materialItemId: b }, user);
    expect((await orderFigures(c(), r.orderId)).wip.toString()).toBe('2');
    await refuse(returnPull(c(), { orderId: r.orderId, pullNo: 1, materialItemId: b }, user), 'انرجّع');
    // the whole pull: a comes back into the same two lots
    await returnPull(c(), { orderId: r.orderId, pullNo: 1 }, user);
    lots = await batchesOfItem(c(), a, { withCost: true, includeClosed: true });
    expect(lots.map((x) => [x.number, x.qtyOnHand, x.status, x.unitCost])).toEqual([[l1.number, '10.000', 'OPEN', '0.100000'], [l2.number, '10.000', 'OPEN', '0.200000']]);
    const f = await orderFigures(c(), r.orderId);
    expect(f.wip.toString()).toBe('0');
    expect(f.materials).toHaveLength(0);
    // an order that holds nothing can be cancelled; then it takes no more
    await cancelOrder(c(), r.orderId, user);
    await refuse(pullMaterials(c(), { orderId: r.orderId, lines: [{ materialItemId: a, qty: '1' }] }, user), 'ملغي');
  });

  it('with a recipe: «حسب الوصفة» suggests 2,000 from 20 L at 10 مل a piece; the order keeps the version it was opened with', async () => {
    const liquid = await mat('سائل');
    const product = await prod('منتج الوصفة');
    await buy(liquid, '100', '10');
    const rec = await createRecipe(c(), { itemId: product, lines: [{ materialItemId: liquid, qty: '0.01' }] }, user);
    const a = await componentsFor(c(), { productId: product, warehouseId: wh, withCost: true, all: false });
    expect(a.recipe?.version).toBe(1);
    expect(a.lines.map((l) => [l.name, l.available, l.qtyPerUnit])).toEqual([['سائل', '100.000', '0.01']]);
    expect(prefillQty('0.01', '2000')).toBe('20');
    const r = await pullMaterials(c(), { open: { ...open(product, '2000') }, lines: [{ materialItemId: liquid, qty: '20' }] }, user);
    expect(await suggestPieces(c(), r.orderId)).toBe('2000');
    const o1 = await c().assemblyOrder.findUniqueOrThrow({ where: { id: r.orderId } });
    await addRecipeVersion(c(), rec.recipeId, { lines: [{ materialItemId: liquid, qty: '0.02' }] }, user);
    expect((await c().assemblyOrder.findUniqueOrThrow({ where: { id: r.orderId } })).recipeVersionId).toBe(o1.recipeVersionId);
    expect(await suggestPieces(c(), r.orderId)).toBe('2000'); // still version 1
    const r2 = await pullMaterials(c(), { open: open(product), lines: [{ materialItemId: liquid, qty: '1' }] }, user);
    expect((await c().assemblyOrder.findUniqueOrThrow({ where: { id: r2.orderId } })).recipeVersionId).not.toBe(o1.recipeVersionId);
    expect((await recipesOf(c(), product))[0]!.version).toBe(2);
  });

  it('components: referenced ones first, «كل المكوّنات» adds the rest; no price key without the cost key; no recipe → nothing pre-filled', async () => {
    const used = await mat('مكوّن مربوط'), other = await mat('مكوّن غير مربوط');
    const product = await prod('منتج المراجع');
    await buy(used, '10', '1');
    await buy(other, '10', '3');
    await setComponentUses(c(), used, [product], user);
    const some = await componentsFor(c(), { productId: product, warehouseId: wh, withCost: true, all: false });
    expect(some.lines.map((l) => l.name)).toEqual(['مكوّن مربوط']);
    expect(some.recipe).toBeNull();
    expect(some.lines[0]!.qtyPerUnit).toBeNull();
    expect(some.lines[0]!.next?.unitCost).toBe('0.100000');
    const all = await componentsFor(c(), { productId: product, warehouseId: wh, withCost: true, all: true });
    expect(all.lines.filter((l) => l.name.startsWith('مكوّن ')).map((l) => [l.name, l.referenced])).toEqual([['مكوّن مربوط', true], ['مكوّن غير مربوط', false]]);
    const blind = await componentsFor(c(), { productId: product, warehouseId: wh, withCost: false, all: true });
    expect(JSON.stringify(blind)).not.toContain('0.1000');
    expect(blind.lines.every((l) => l.next === null || l.next.unitCost === null)).toBe(true);
    // a second lot is named when there is one
    await buy(used, '5', '2');
    expect((await componentsFor(c(), { productId: product, warehouseId: wh, withCost: true, all: false })).lines[0]!.after?.unitCost).toBe('0.400000');
  });

  it('a lot taken with no price: «كلفة ناقصة», the output is costPending until the lot is priced, then it carries its share', async () => {
    const m = await mat('مادة بلا سعر');
    const product = await prod('منتج ناقص');
    const lot = await buy(m, '10', null); // «بدون سعر»
    const r = await pullMaterials(c(), { open: open(product), lines: [{ materialItemId: m, qty: '4' }] }, user);
    expect((await orderFigures(c(), r.orderId)).unpricedLots).toBe(1);
    expect((await orderView(c(), r.orderId, true))!.incompleteCost).toBe(true);
    const fin = await finishOrder(c(), { orderId: r.orderId, pieces: '4' }, user);
    expect(fin.costPending).toBe(true);
    const out = await c().batch.findUniqueOrThrow({ where: { id: fin.batchId } });
    expect(out.costPending).toBe(true);
    expect((await batchesOfItem(c(), product, { withCost: true }))[0]!.unitCost).toBeNull();
    // the lot is priced at 20 for 10: the 4 units the order took are worth 8 → the output batch now has a price
    await priceBatch(c(), { batchId: lot.id, lines: [line('20')], day: today }, user);
    const after = await c().batch.findUniqueOrThrow({ where: { id: fin.batchId } });
    expect(after.costPending).toBe(false);
    expect(after.valueBase.toString()).toBe('8');
    expect((await batchesOfItem(c(), product, { withCost: true }))[0]!.unitCost).toBe('2.000000');
    // the material's left 6 carry 12; nothing fell into a price-difference expense
    expect((await c().batch.findUniqueOrThrow({ where: { id: lot.id } })).valueBase.toString()).toBe('12');
    const diff = await c().journalLine.findMany({ where: { account: 'EXPENSE', batchId: lot.id } });
    expect(diff).toHaveLength(0);
  });

  it('a lot priced while the order is still open lands in the WIP, so the unit cost at «جاهز» includes it', async () => {
    const m = await mat('مادة تتسعّر');
    const product = await prod('منتج مفتوح');
    const lot = await buy(m, '10', null);
    const r = await pullMaterials(c(), { open: open(product), lines: [{ materialItemId: m, qty: '5' }] }, user);
    await priceBatch(c(), { batchId: lot.id, lines: [line('10')], day: today }, user);
    expect((await orderFigures(c(), r.orderId)).wip.toString()).toBe('5');
    expect((await orderFigures(c(), r.orderId)).unpricedLots).toBe(0);
    const fin = await finishOrder(c(), { orderId: r.orderId, pieces: '5' }, user);
    expect(fin.costPending).toBe(false);
    expect(fin.unitCost).toBe('1.000000');
    // a return of that pull gives the lot back its value
    // (nothing to return now — the order is done): the lot keeps 5 left worth 5
    expect((await c().batch.findUniqueOrThrow({ where: { id: lot.id } })).valueBase.toString()).toBe('5');
  });

  it('a finished order’s cost does not change when a lot it used is corrected later', async () => {
    const m = await mat('مادة تصحيح');
    const product = await prod('منتج مقفول');
    const lot = await buy(m, '10', '10');
    const r = await pullMaterials(c(), { open: open(product), lines: [{ materialItemId: m, qty: '5' }] }, user);
    const fin = await finishOrder(c(), { orderId: r.orderId, pieces: '5' }, user);
    await correctPrice(c(), { batchId: lot.id, walletId: usd, amount: '10', reason: 'فاتورة أغلى', day: today }, user);
    const out = await c().batch.findUniqueOrThrow({ where: { id: fin.batchId } });
    expect(out.valueBase.toString()).toBe('5');
    expect((await batchesOfItem(c(), product, { withCost: true }))[0]!.unitCost).toBe('1.000000');
    // what is left of the lot rose: 5 units now carry 10
    expect((await c().batch.findUniqueOrThrow({ where: { id: lot.id } })).valueBase.toString()).toBe('10');
  });

  it('«احفظها وصفة» is offered once, only for a product with no recipe: version 1 = pulled net of returns ÷ pieces', async () => {
    const a = await mat('مكوّن وصفة أ'), b = await mat('مكوّن وصفة ب');
    const product = await prod('منتج بلا وصفة');
    await buy(a, '100', '10');
    await buy(b, '100', '10');
    const r = await pullMaterials(c(), { open: open(product), lines: [{ materialItemId: a, qty: '30' }, { materialItemId: b, qty: '20' }] }, user);
    await returnPull(c(), { orderId: r.orderId, pullNo: 1, materialItemId: b }, user); // b comes back
    await pullMaterials(c(), { orderId: r.orderId, lines: [{ materialItemId: b, qty: '10' }] }, user);
    expect(await recipeOffered(c(), r.orderId)).toBe(false); // not before «جاهز»
    await finishOrder(c(), { orderId: r.orderId, pieces: '10' }, user);
    expect(await recipeOffered(c(), r.orderId)).toBe(true);
    await saveAsRecipe(c(), r.orderId, user);
    const [rec] = await recipesOf(c(), product);
    expect(rec!.version).toBe(1);
    expect(rec!.lines.map((l) => [l.materialName, l.qtyPerUnit])).toEqual([['مكوّن وصفة أ', '3'], ['مكوّن وصفة ب', '1']]);
    expect(await recipeOffered(c(), r.orderId)).toBe(false);
    await refuse(saveAsRecipe(c(), r.orderId, user), 'ما بتنعرض');
    // a product that already has one is never offered; and «مش هلّق» ends the offer
    const r2 = await pullMaterials(c(), { open: open(product), lines: [{ materialItemId: a, qty: '3' }] }, user);
    await finishOrder(c(), { orderId: r2.orderId, pieces: '1' }, user);
    expect(await recipeOffered(c(), r2.orderId)).toBe(false);
    const p2 = await prod('منتج مش هلّق');
    const r3 = await pullMaterials(c(), { open: open(p2), lines: [{ materialItemId: a, qty: '3' }] }, user);
    await finishOrder(c(), { orderId: r3.orderId, pieces: '3' }, user);
    expect(await recipeOffered(c(), r3.orderId)).toBe(true);
    await dismissRecipeOffer(c(), r3.orderId);
    expect(await recipeOffered(c(), r3.orderId)).toBe(false);
    expect((await recipesOf(c(), p2))).toHaveLength(0);
  });

  it('a product with colours and sizes: the pieces split must add up', async () => {
    const m = await mat('مادة بالألوان');
    const product = (await createItem(c(), { name: 'منتج بألوان', kind: 'PRODUCT', sourcing: 'IN_HOUSE', hasVariants: true } as never, user)).id;
    const v = await Promise.all(['أحمر', 'أزرق'].map((l) => addVariant(c(), product, l, [l], user)));
    await buy(m, '10', '10');
    const r = await pullMaterials(c(), { open: open(product), lines: [{ materialItemId: m, qty: '10' }] }, user);
    await refuse(finishOrder(c(), { orderId: r.orderId, pieces: '10', variants: [{ itemVariantId: v[0]!.id, qty: '4' }, { itemVariantId: v[1]!.id, qty: '5' }] }, user), 'المجموع 9 والدفعة 10 — الفرق 1');
    const fin = await finishOrder(c(), { orderId: r.orderId, pieces: '10', variants: [{ itemVariantId: v[0]!.id, qty: '4' }, { itemVariantId: v[1]!.id, qty: '6' }] }, user);
    const rows = await c().batchVariantQty.findMany({ where: { batchId: fin.batchId } });
    expect(rows.map((x) => x.qtyOnHand.toString()).sort()).toEqual(['4', '6']);
    const moves = await c().stockMove.findMany({ where: { batchId: fin.batchId, type: 'OUTPUT' } });
    expect(moves.reduce((s, x) => s.plus(D(x.valueBase)), D('0')).toString()).toBe('10');
  });

  it('cost is a key: without it the order view carries no value, no cost lines and no price', async () => {
    const m = await mat('مادة سرية');
    const product = await prod('منتج سري');
    await buy(m, '2', '2');
    const r = await pullMaterials(c(), { open: open(product), lines: [{ materialItemId: m, qty: '2' }] }, user);
    await addAssemblyCost(c(), { orderId: r.orderId, line: line('1'), day: today }, user);
    const blind = (await orderView(c(), r.orderId, false))!;
    expect(blind.wip).toBeNull();
    expect(blind.costs).toBeNull();
    expect(blind.materials.every((x) => x.value === null)).toBe(true);
    const seen = (await orderView(c(), r.orderId, true))!;
    expect(seen.wip).toBe('3.000000');
    expect(seen.costs).toHaveLength(1);
    const rows = await listOrders(c(), { status: 'OPEN', withCost: false });
    expect(rows.every((x) => x.wip === null)).toBe(true);
  });

  it('the database refuses to edit or delete a pull, a cost or an order; ledger stays balanced; a base amount must be the base currency’s', async () => {
    const m = await mat('مادة محمية');
    const product = await prod('منتج محمي');
    await buy(m, '2', '2');
    const r = await pullMaterials(c(), { open: open(product), lines: [{ materialItemId: m, qty: '1' }] }, user);
    const pull = await c().assemblyPull.findFirstOrThrow({ where: { assemblyOrderId: r.orderId } });
    await expect(c().assemblyPull.update({ where: { id: pull.id }, data: { qty: '9' } })).rejects.toThrow();
    await expect(c().assemblyPull.delete({ where: { id: pull.id } })).rejects.toThrow();
    await expect(c().assemblyOrder.delete({ where: { id: r.orderId } })).rejects.toThrow();
    await expect(c().assemblyOrder.update({ where: { id: r.orderId }, data: { productItemId: 'x' } })).rejects.toThrow();
    await finishOrder(c(), { orderId: r.orderId, pieces: '1' }, user);
    await expect(c().assemblyOrder.update({ where: { id: r.orderId }, data: { status: 'OPEN' } })).rejects.toThrow();
    const sum = await c().journalLine.aggregate({ _sum: { amountBase: true } });
    expect(D(sum._sum.amountBase ?? '0').toString()).toBe('0');
    await refuse(
      post(c(), { key: 'bad-base', occurredOn: today, docType: 'TEST', docId: 'b', lines: [{ account: 'WIP', amount: '1.000', baseAmount: '1.2', currencyCode: 'USD' }, { account: 'STOCK_MATERIALS', amount: '-1.000', baseAmount: '-1.2', currencyCode: 'USD' }] }),
      'مو متقاربين'
    );
    await expect(post(c(), { key: 'bad-cur', occurredOn: today, docType: 'TEST', docId: 'b', lines: [{ account: 'WIP', amount: '1.000', baseAmount: '1.41', currencyCode: 'JOD' }, { account: 'STOCK_MATERIALS', amount: '-1.000', baseAmount: '-1.41', currencyCode: 'JOD' }] })).rejects.toBeInstanceOf(LedgerError);
    // an exact six-place stock move posts as it is
    const { entry } = await post(c(), { key: 'six', occurredOn: today, docType: 'TEST', docId: 's', lines: [{ account: 'WIP', amount: '0.133', baseAmount: '0.133333', currencyCode: 'USD' }, { account: 'STOCK_MATERIALS', amount: '-0.133', baseAmount: '-0.133333', currencyCode: 'USD' }] });
    expect(entry.lines.map((l) => l.amountBase.toString())).toEqual(['0.133333', '-0.133333']);
  });
  it('«ألغِ الكلفة»: a cost added by mistake is reversed (the order\'s WIP falls, the wallet gets it back), once, with a reason; a reversal is not reversed; then the empty order can be cancelled', async () => {
    const m = await mat('مادة التراجع');
    const product = await prod('منتج التراجع');
    await buy(m, '2', '2');
    const r = await pullMaterials(c(), { open: open(product), lines: [{ materialItemId: m, qty: '2' }] }, user);
    await returnPull(c(), { orderId: r.orderId, pullNo: 1 }, user);
    const walletBefore = (await acct('WALLET')).toString();
    await addAssemblyCost(c(), { orderId: r.orderId, line: { ...line('3'), commission: '1' }, day: today }, user);
    expect((await orderFigures(c(), r.orderId)).wip.toString()).toBe('4');
    const cost = await c().assemblyCost.findFirstOrThrow({ where: { assemblyOrderId: r.orderId } });
    await refuse(reverseAssemblyCost(c(), { costId: cost.id, reason: '  ' }, user), 'ليش');
    await reverseAssemblyCost(c(), { costId: cost.id, reason: 'كتبتها بالغلط' }, user);
    expect((await orderFigures(c(), r.orderId)).wip.toString()).toBe('0');
    expect((await acct('WALLET')).toString()).toBe(walletBefore); // the money is back, in the same wallet
    const rows = await c().assemblyCost.findMany({ where: { assemblyOrderId: r.orderId }, orderBy: { createdAt: 'asc' } });
    expect(rows.map((x) => x.amount.toString())).toEqual(['3', '-3']); // the original stays, a mirror row beside it
    expect((await orderView(c(), r.orderId, true))!.costs!.map((x) => [x.canReverse, x.reversed])).toEqual([[false, true], [false, true]]);
    await refuse(reverseAssemblyCost(c(), { costId: cost.id, reason: 'مرة تانية' }, user), 'انلغت من قبل');
    await refuse(reverseAssemblyCost(c(), { costId: rows[1]!.id, reason: 'عكس العكس' }, user), 'معكوسة');
    await refuse(reverseAssemblyCost(c(), { costId: cost.id, reason: 'x'.repeat(301) }, user), '300');
    await refuse(reverseAssemblyCost(c(), { costId: cost.id, orderId: 'another-order', reason: 'ليش' }, user), 'مو موجودة');
    expect((await c().journalLine.aggregate({ where: { account: 'WIP', assemblyOrderId: r.orderId }, _sum: { amountBase: true } }))._sum.amountBase?.toString()).toBe('0'); // the order's WIP lines net to zero
    await cancelOrder(c(), r.orderId, user); // it holds nothing now
    await refuse(reverseAssemblyCost(c(), { costId: cost.id, reason: 'بعد الإلغاء' }, user), 'ملغي');
    expect((await ledgerIsBalanced(c())).ok).toBe(true);
  });
});
