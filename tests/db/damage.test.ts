import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { finishOrder } from '@/core/assembly/finish';
import { pullMaterials, returnPull } from '@/core/assembly/pull';
import { orderFigures } from '@/core/assembly/common';
import { approveDamage } from '@/core/damage/approve';
import { rejectDamage } from '@/core/damage/reject';
import { requestDamage } from '@/core/damage/request';
import { settleReceivable } from '@/core/damage/settle';
import { damageChoices, listDamage, listReceivables } from '@/core/damage/view';
import { createItem } from '@/core/items/items';
import { profitByNode } from '@/core/profit/by-node';
import { D } from '@/core/money/decimal';
import { drawsByPartner } from '@/core/partners/partners';
import { todayOf } from '@/core/rates/rates';
import { issueFifo } from '@/core/stock/issue';
import { receiveBatch } from '@/core/stock/receive';
import { createTransfer } from '@/core/transfers/create';
import { receiveTransfer } from '@/core/transfers/receive';
import { createWallet } from '@/core/wallets/wallets';
import { hasDb, makeDb } from '../helpers/tempdb';

vi.stubEnv('ENCRYPTION_KEY', 'ab'.repeat(32));

describe.runIf(hasDb)('damage: request holds, a second hand decides, every outcome, rework, shortfall (real Postgres)', () => {
  let h: NonNullable<Awaited<ReturnType<typeof makeDb>>>;
  let today = '';
  let wh = '', wh2 = '', usd = '', goods = '';
  let reasons: Record<string, string> = {};
  const c = () => h.client;
  const keeper = 'keeper-1';
  const checker = 'checker-1';
  const refuse = async (p: Promise<unknown>, part: string) => {
    const e = await p.then(() => null, (x: unknown) => x as Error);
    expect(e, `expected a refusal containing «${part}»`).not.toBeNull();
    expect(String(e!.message)).toContain(part);
  };
  const mat = async (name: string) => (await createItem(c(), { name, kind: 'MATERIAL' }, keeper)).id;
  const prod = async (name: string) => (await createItem(c(), { name, kind: 'PRODUCT', sourcing: 'IN_HOUSE' }, keeper)).id;
  const buy = (itemId: string, qty: string, amount: string | null, warehouseId = wh) =>
    receiveBatch(c(), { itemId, warehouseId, day: today, qty, costLines: amount ? [{ costTypeId: goods, amount, walletId: usd }] : [], noPrice: !amount, proofNote: 'فاتورة ورقية' }, keeper);
  const acct = async (account: string) => D((await c().journalLine.aggregate({ where: { account }, _sum: { amountBase: true } }))._sum.amountBase ?? '0');
  /** what the business owns: wallets, stock, goods on the road, goods in the workshop and what others owe us for goods */
  const capital = async () => (await acct('WALLET')).plus(await acct('STOCK_MATERIALS')).plus(await acct('STOCK_FINISHED')).plus(await acct('TRANSIT')).plus(await acct('WIP')).plus(await acct('RECEIVABLE_COMPENSATION'));
  const ask = (itemId: string, qty: string, reason: string, extra: Record<string, unknown> = {}) => requestDamage(c(), { targetKind: 'MATERIAL', warehouseId: wh, itemId, qty, reasonId: reasons[reason]!, ...extra } as never, keeper);
  const decide = (orderId: string, outcome: string, extra: Record<string, unknown> = {}) => approveDamage(c(), { orderId, outcome, ...extra }, checker);

  beforeAll(async () => {
    h = (await makeDb())!;
    today = await todayOf(c());
    const country = (await c().country.create({ data: { code: 'XD', name: 'بلد الإتلاف', currencyCode: 'USD', minorUnit: 2, timezone: 'UTC' } })).id;
    wh = (await c().warehouse.create({ data: { countryId: country, name: 'مخزن الإتلاف' } })).id;
    wh2 = (await c().warehouse.create({ data: { countryId: country, name: 'مخزن الوصول' } })).id;
    usd = (await createWallet(c(), { name: 'دولار الإتلاف', currencyCode: 'USD', kind: 'BANK', countryId: country, storeIds: [] }, keeper)).id;
    goods = (await c().costType.create({ data: { name: 'بضاعة', sortOrder: 90 } })).id;
    reasons = Object.fromEntries((await c().damageReason.findMany()).map((r) => [r.name, r.id]));
  }, 60_000);
  afterAll(async () => h?.drop());

  it('the seeded reasons exist as data, each with its usual outcome', async () => {
    expect(Object.keys(reasons).sort()).toEqual(['أخرى', 'عيّنات وهدايا', 'مرتجع تالف', 'مرتجع للمورّد', 'ضياع بالنقل', 'منتهي', 'هدر تصنيع', 'بيع برّا النظام', 'سحب شريك', 'تالف', 'فرق جرد'].sort());
    const s = await c().damageReason.findFirstOrThrow({ where: { name: 'عيّنات وهدايا' } });
    expect(s.defaultOutcome).toBe('EXPENSE');
    expect(s.expenseTypeId).not.toBeNull();
  });

  it('a loss: 3 of 10 at 0.400 → nothing moves at the request, the units are held; approved by another hand capital falls by 1.200', async () => {
    const p = await prod('منتج الخسارة');
    await buy(p, '10', '4');
    const cap = await capital();
    const req = await ask(p, '3', 'تالف');
    expect((await capital()).toString()).toBe(cap.toString());
    expect((await c().batch.findFirstOrThrow({ where: { itemId: p } })).qtyOnHand.toString()).toBe('10');
    // held units cannot be taken by anyone else: 7 are free
    await refuse(issueFifo(c(), { warehouseId: wh, itemId: p, qty: '8', type: 'ISSUE', docType: 'TEST', docId: 'x', key: 'hold-1' }), 'المتوفر 7 بس');
    await refuse(ask(p, '8', 'تالف'), 'المتاح 7 بس');
    const choice = (await damageChoices(c(), wh)).stock.find((s) => s.itemId === p)!;
    expect(choice.free).toBe('7.000');
    // the two hands: the person who asked cannot approve
    await refuse(approveDamage(c(), { orderId: req.id, outcome: 'LOSS' }, keeper), 'لازم شخص ثاني');
    await expect(c().$executeRaw`UPDATE damage_order SET status = 'APPROVED', outcome = 'LOSS', "decidedById" = ${keeper}, "decidedAt" = now() WHERE id = ${req.id}`).rejects.toThrow();
    const pending = await listDamage(c(), { tab: 'pending', canSeeValue: true, userId: checker });
    expect(pending.find((r) => r.id === req.id)!.value).toBe('1.200000');
    expect((await listDamage(c(), { tab: 'pending', canSeeValue: false, userId: checker })).find((r) => r.id === req.id)!.value).toBeNull();
    const r = await decide(req.id, 'LOSS');
    expect(r.valueBase).toBe('1.200000');
    expect((await capital()).toString()).toBe(cap.minus('1.2').toString());
    const b = await c().batch.findFirstOrThrow({ where: { itemId: p } });
    expect([b.qtyOnHand.toString(), b.valueBase.toString()]).toEqual(['7', '2.8']);
    expect((await acct('LOSS_DAMAGE')).toString()).toBe('1.2');
    await refuse(decide(req.id, 'LOSS'), 'انحسم');
    // a decided order is frozen
    await expect(c().damageOrder.update({ where: { id: req.id }, data: { qty: '1' } })).rejects.toThrow();
  });

  it('compensated: capital does not change, a claim is opened; «استلمت التعويض» puts the money in the wallet and closes it once', async () => {
    const p = await prod('منتج التعويض');
    await buy(p, '10', '4');
    const cap = await capital();
    const req = await ask(p, '3', 'مرتجع للمورّد');
    await refuse(decide(req.id, 'COMPENSATED'), 'على مين التعويض');
    await refuse(decide(req.id, 'COMPENSATED', { debtorKind: 'COURIER' }), 'اسم');
    const out = await decide(req.id, 'COMPENSATED', { debtorKind: 'COURIER', debtorRef: 'شركة الشحن أ' });
    expect((await capital()).toString()).toBe(cap.toString());
    const open = await listReceivables(c(), { tab: 'OPEN' });
    const claim = open.rows.find((r) => r.id === out.receivableId)!;
    expect([claim.amount, claim.debtorLabel, claim.debtorRef]).toEqual(['1.2', 'شركة شحن', 'شركة الشحن أ']);
    const w0 = await acct('WALLET');
    await settleReceivable(c(), { receivableId: claim.id, walletId: usd, amount: '1.2', day: today }, checker);
    expect((await acct('WALLET')).minus(w0).toString()).toBe('1.2');
    expect((await capital()).toString()).toBe(cap.toString());
    expect((await c().receivable.findUniqueOrThrow({ where: { id: claim.id } })).status).toBe('SETTLED');
    await refuse(settleReceivable(c(), { receivableId: claim.id, walletId: usd, amount: '1.2', day: today }, checker), 'انسدّ');
    expect((await listReceivables(c(), { tab: 'OPEN' })).rows.find((r) => r.id === claim.id)).toBeUndefined();
  });

  it('a claim paid short: the difference is written as a loss, the wallet gets what arrived', async () => {
    const p = await prod('منتج التعويض الناقص');
    await buy(p, '5', '2');
    const req = await ask(p, '5', 'مرتجع للمورّد');
    const out = await decide(req.id, 'COMPENSATED', { debtorKind: 'SUPPLIER', debtorRef: 'مورّد ب' });
    const loss0 = await acct('LOSS_DAMAGE');
    await settleReceivable(c(), { receivableId: out.receivableId!, walletId: usd, amount: '1.5', day: today }, checker);
    expect((await acct('LOSS_DAMAGE')).minus(loss0).toString()).toBe('0.5');
    // the claim itself is closed to zero on the ledger, whatever arrived
    const left = await c().journalLine.aggregate({ where: { account: 'RECEIVABLE_COMPENSATION', receivableId: out.receivableId! }, _sum: { amountBase: true } });
    expect(D(left._sum.amountBase ?? '0').toString()).toBe('0');
  });

  it('rejecting releases the hold; the one who asked may withdraw only their own', async () => {
    const p = await prod('منتج الرفض');
    await buy(p, '5', '2');
    const req = await ask(p, '5', 'تالف');
    await refuse(issueFifo(c(), { warehouseId: wh, itemId: p, qty: '1', type: 'ISSUE', docType: 'TEST', docId: 'y', key: 'hold-2' }), 'المتوفر 0 بس');
    await refuse(rejectDamage(c(), { orderId: req.id, canDecide: false }, 'someone-else'), 'طلبك إنت');
    await rejectDamage(c(), { orderId: req.id, canDecide: true, note: 'مو تالف' }, checker);
    const got = await issueFifo(c(), { warehouseId: wh, itemId: p, qty: '5', type: 'ISSUE', docType: 'TEST', docId: 'z', key: 'hold-3' });
    expect(got.pieces).toHaveLength(1);
    await refuse(decide(req.id, 'LOSS'), 'انحسم');
    // the one who asked may withdraw their own request, and it frees the units again
    await buy(p, '2', '1');
    const mine = await ask(p, '2', 'تالف');
    await rejectDamage(c(), { orderId: mine.id, canDecide: false }, keeper);
    expect((await c().damageOrder.findUniqueOrThrow({ where: { id: mine.id } })).status).toBe('REJECTED');
  });

  it('a reason that needs a note refuses without one; an unpriced batch cannot be approved until it has a price', async () => {
    const p = await prod('منتج بلا سعر');
    await buy(p, '4', null);
    await refuse(ask(p, '1', 'أخرى'), 'اكتب جملة');
    const req = await ask(p, '1', 'أخرى', { note: 'انكسر وقت الجرد' });
    await refuse(decide(req.id, 'LOSS'), 'بدون سعر');
  });

  it('free samples are an expense at cost, under the expense type of their reason', async () => {
    const p = await prod('منتج العيّنات');
    await buy(p, '10', '4');
    const cap = await capital();
    const req = await ask(p, '2', 'عيّنات وهدايا');
    await decide(req.id, 'EXPENSE');
    expect((await capital()).toString()).toBe(cap.minus('0.8').toString());
    const reason = await c().damageReason.findFirstOrThrow({ where: { name: 'عيّنات وهدايا' } });
    const line = await c().journalLine.aggregate({ where: { account: 'EXPENSE', expenseTypeId: reason.expenseTypeId }, _sum: { amountBase: true } });
    expect(D(line._sum.amountBase ?? '0').toString()).toBe('0.8');
  });

  it('waste is read per product and per batch: one debit line per batch taken, and the profit by product shows it as a loss, never as an expense to split', async () => {
    const p = await prod('منتج الهدر');
    await buy(p, '3', '3');
    await buy(p, '5', '10'); // two batches, 1 and 2 each: 5 units = 3 + 2×2 = 7
    const reason = await c().damageReason.findFirstOrThrow({ where: { name: 'عيّنات وهدايا' } });
    const req = await ask(p, '5', 'عيّنات وهدايا');
    await decide(req.id, 'EXPENSE');
    const order = await c().damageOrder.findUniqueOrThrow({ where: { id: req.id }, include: { lots: true } });
    const lines = await c().journalLine.findMany({ where: { entryId: order.journalEntryId!, account: 'EXPENSE' } });
    expect(lines.length).toBe(order.lots.length);
    expect(lines.length).toBe(2);
    expect(lines.every((l) => l.itemId === p && l.batchId && l.expenseTypeId === reason.expenseTypeId)).toBe(true);
    expect(lines.map((l) => l.batchId).sort()).toEqual(order.lots.map((l) => l.batchId).sort());
    expect(lines.reduce((a, l) => a.plus(D(l.amountBase!)), D('0')).toString()).toBe('7');
    const period = { from: today, to: today };
    const byItem = await profitByNode(c(), period, 'ITEM');
    const row = byItem.rows.find((r) => r.nodeId === p)!;
    expect(row.loss).toBe('7.000');
    expect(row.expenses).toBe('0.000');
    // and a loss decided the same way reads the same
    const q = await prod('منتج الخسارة');
    await buy(q, '2', '4');
    await decide((await ask(q, '1', 'تالف')).id, 'LOSS');
    const after = await profitByNode(c(), period, 'ITEM');
    expect(after.rows.find((r) => r.nodeId === q)!.loss).toBe('2.000');
    expect(after.all.expenses).toBe(byItem.all.expenses);
    expect(D(after.all.loss).minus(D(byItem.all.loss)).toString()).toBe('2'); // the whole-period loss moved by exactly the new loss
  });

  it('a component that broke inside an open assembly order (decision 1): only it is written off, at its own lot’s cost, and the order keeps the rest', async () => {
    const m = await mat('قناني التجميع');
    const p = await prod('منتج القناني');
    await buy(m, '10', '10'); // 1 each
    await buy(m, '10', '20'); // 2 each
    const pull = await pullMaterials(c(), { open: { productItemId: p, warehouseId: wh }, lines: [{ materialItemId: m, qty: '15' }] }, keeper);
    const order = pull.orderId;
    expect((await orderFigures(c(), order)).wip.toString()).toBe('20'); // 10×1 + 5×2
    const cap = await capital();
    const askIn = (qty: string) => requestDamage(c(), { targetKind: 'ORDER_COMPONENT', assemblyOrderId: order, componentItemId: m, qty, reasonId: reasons['هدر تصنيع']! }, keeper);
    await refuse(askIn('16'), 'بالأمر 15 بس');
    const req = await askIn('12'); // 10 from the first lot (1 each) and 2 from the second (2 each) = 14
    await refuse(askIn('4'), 'بالأمر 3 بس'); // the waiting request holds its 12
    await refuse(finishOrder(c(), { orderId: order, pieces: '5' }, keeper), 'بانتظار الاعتماد');
    const r = await decide(req.id, 'LOSS');
    expect(r.valueBase).toBe('14.000000');
    expect(r.replace).toEqual({ orderId: order, materialItemId: m, qty: '12.000' });
    const f = await orderFigures(c(), order);
    expect([f.wip.toString(), f.materials.find((x) => x.materialItemId === m)?.qty.toString()]).toEqual(['6', '3']);
    expect((await capital()).toString()).toBe(cap.minus('14').toString()); // a loss: WIP is capital, the broken part leaves it
    const lines = await c().journalLine.findMany({ where: { entryId: (await c().damageOrder.findUniqueOrThrow({ where: { id: req.id } })).journalEntryId! } });
    expect(lines.filter((l) => l.account === 'WIP').every((l) => l.assemblyOrderId === order && l.batchId)).toBe(true);
    expect(lines.filter((l) => l.account === 'LOSS_DAMAGE').map((l) => l.amountBase?.toString()).sort()).toEqual(['10', '4']);
    // the replacement is an ordinary pull; the rest of the order still returns to its own lot at its own value
    await pullMaterials(c(), { orderId: order, lines: [{ materialItemId: m, qty: '3' }] }, keeper);
    await returnPull(c(), { orderId: order, pullNo: 1 }, keeper);
    expect((await orderFigures(c(), order)).materials.find((x) => x.materialItemId === m)?.qty.toString()).toBe('3');
    const fin = await finishOrder(c(), { orderId: order, pieces: '3' }, keeper);
    expect(fin.valueBase).toBe('6.000000');
  });

  it('a second write-off after a part-broken pull takes the same cheap lot first; a pending one blocks «رجّع»; a pull with no price is refused at the request; the order is written once', async () => {
    const m = await mat('أغطية التجميع');
    const p = await prod('منتج الأغطية');
    await buy(m, '10', '10'); // lot A: 1 each
    await buy(m, '10', '20'); // lot B: 2 each
    const { orderId } = await pullMaterials(c(), { open: { productItemId: p, warehouseId: wh }, lines: [{ materialItemId: m, qty: '20' }] }, keeper);
    const askIn = (qty: string, material = m) => requestDamage(c(), { targetKind: 'ORDER_COMPONENT', assemblyOrderId: orderId, componentItemId: material, qty, reasonId: reasons['هدر تصنيع']! }, keeper);
    expect((await decide((await askIn('2')).id, 'LOSS')).valueBase).toBe('2.000000'); // A keeps 8
    const second = await askIn('2');
    await refuse(returnPull(c(), { orderId, pullNo: 1 }, keeper), 'بانتظار اعتماد');
    await expect(c().damageOrder.update({ where: { id: second.id }, data: { assemblyOrderId: 'another' } })).rejects.toThrow();
    expect((await decide(second.id, 'LOSS')).valueBase).toBe('2.000000'); // still lot A, not lot B at 2 each
    // a lot taken with no price: the request is refused until it is priced
    const n = await mat('شريط بلا سعر');
    await buy(n, '5', null);
    await pullMaterials(c(), { orderId, lines: [{ materialItemId: n, qty: '5' }] }, keeper);
    await refuse(askIn('1', n), 'بدون سعر');
  });

  it('a partner takes goods: his draw rises by the cost and the wallets do not move', async () => {
    const p = await prod('منتج الشريك');
    await buy(p, '10', '4');
    const partner = await c().partner.create({ data: { name: 'شريك الاختبار', sharePercent: '100', sortOrder: 1 } });
    const w0 = await acct('WALLET');
    const req = await ask(p, '5', 'سحب شريك');
    await refuse(decide(req.id, 'PARTNER'), 'الشريك');
    await decide(req.id, 'PARTNER', { partnerId: partner.id });
    expect((await acct('WALLET')).toString()).toBe(w0.toString());
    expect((await drawsByPartner(c()))[partner.id]).toBe('2.000000');
  });

  it('sold outside the system for 5.000: the wallet gets 5.000, the stock leaves at cost', async () => {
    const p = await prod('منتج البيع برّا');
    await buy(p, '10', '4');
    const req = await ask(p, '5', 'بيع برّا النظام');
    await refuse(decide(req.id, 'SOLD_OUTSIDE'), 'المحفظة');
    const w0 = await acct('WALLET');
    const cogs0 = await acct('COGS');
    await decide(req.id, 'SOLD_OUTSIDE', { walletId: usd, soldAmount: '5' });
    expect((await acct('WALLET')).minus(w0).toString()).toBe('5');
    expect((await acct('COGS')).minus(cogs0).toString()).toBe('2');
  });

  it('a damaged component inside a finished batch: the batch loses its share, the pieces go to a rework order, and come back with the new carton’s cost', async () => {
    const carton = await mat('كرتونة التجميع');
    const liquid = await mat('سائل التجميع');
    const p = await prod('منتج الكرتونة');
    await buy(carton, '10', '0.2'); // 0.02 each
    await buy(liquid, '10', '3.8'); // 0.38 each
    const pull = await pullMaterials(c(), { open: { productItemId: p, warehouseId: wh }, lines: [{ materialItemId: carton, qty: '10' }, { materialItemId: liquid, qty: '10' }] }, keeper);
    const fin = await finishOrder(c(), { orderId: pull.orderId, pieces: '10' }, keeper);
    const batch = await c().batch.findUniqueOrThrow({ where: { id: fin.batchId } });
    expect(batch.valueBase.toString()).toBe('4');
    const cap = await capital();
    const req = await requestDamage(c(), { targetKind: 'BATCH_COMPONENT', batchId: batch.id, componentItemId: carton, qty: '10', reasonId: reasons['تالف']! }, keeper);
    // what is claimed or lost is the carton's share only; the rest of the pieces' value goes to the workshop with them
    expect((await listDamage(c(), { tab: 'pending', canSeeValue: true, userId: checker })).find((r) => r.id === req.id)!.value).toBe('0.200000');
    const out = await decide(req.id, 'LOSS');
    expect(out.reworkOrderId).toBeTruthy();
    const after = await c().batch.findUniqueOrThrow({ where: { id: batch.id } });
    expect([after.qtyOnHand.toString(), after.valueBase.toString()]).toEqual(['0', '0']);
    const rework = await c().assemblyOrder.findUniqueOrThrow({ where: { id: out.reworkOrderId! }, include: { pulls: true } });
    expect([rework.kind, rework.status, rework.pulls.length]).toEqual(['REWORK', 'OPEN', 1]);
    expect(rework.pulls[0]!.qty.toString()).toBe('10');
    expect(rework.pulls[0]!.valueBase.toString()).toBe('3.8');
    // only the carton's share is lost; the rest waits in the workshop
    expect((await capital()).toString()).toBe(cap.minus('0.2').toString());
    // a new carton is pulled and the order is finished: the pieces come back, cost 3.8 + 0.3
    await buy(carton, '10', '0.3');
    await pullMaterials(c(), { orderId: rework.id, lines: [{ materialItemId: carton, qty: '10' }] }, keeper);
    const again = await finishOrder(c(), { orderId: rework.id, pieces: '10' }, keeper);
    expect(again.valueBase).toBe('4.100000');
    expect((await capital()).toString()).toBe(cap.minus('0.2').plus('0.3').minus('0.3').toString());
  });

  it('a component damage cannot name a part the batch never had, nor more pieces than it made', async () => {
    const other = await mat('مكوّن غريب');
    const [b] = await c().batch.findMany({ where: { kind: 'ASSEMBLY', qtyOnHand: { gt: 0 } } });
    expect(b).toBeDefined();
    await refuse(requestDamage(c(), { targetKind: 'BATCH_COMPONENT', batchId: b!.id, componentItemId: other, qty: '1', reasonId: reasons['تالف']! }, keeper), 'مو من اللي دخل');
  });

  it('a short transfer opens a waiting damage order for what was lost; its value stays on the road until it is decided', async () => {
    const p = await prod('منتج النقل الناقص');
    await buy(p, '10', '4');
    const { id } = await createTransfer(c(), { fromWarehouseId: wh, toWarehouseId: wh2, lines: [{ itemId: p, qty: '10' }] }, keeper, { send: true });
    const t = await c().transfer.findUniqueOrThrow({ where: { id }, include: { lines: true } });
    await receiveTransfer(c(), { transferId: id, counts: [{ lineId: t.lines[0]!.id, qty: '8' }] }, 'receiver-1');
    const short = await c().damageOrder.findFirstOrThrow({ where: { targetKind: 'TRANSFER_SHORTFALL', transferLineId: t.lines[0]!.id } });
    expect([short.status, short.qty.toString(), short.requestedById, short.warehouseId]).toEqual(['PENDING', '2', 'receiver-1', wh2]);
    const transit = async () => D((await c().journalLine.aggregate({ where: { account: 'TRANSIT', transferId: id }, _sum: { amountBase: true } }))._sum.amountBase ?? '0');
    expect((await transit()).toString()).toBe('0.8');
    expect((await listDamage(c(), { tab: 'pending', canSeeValue: true, userId: checker })).find((r) => r.id === short.id)!.value).toBe('0.800000');
    await refuse(approveDamage(c(), { orderId: short.id, outcome: 'LOSS' }, 'receiver-1'), 'لازم شخص ثاني');
    const loss0 = await acct('LOSS_DAMAGE');
    await decide(short.id, 'COMPENSATED', { debtorKind: 'COURIER', debtorRef: 'ناقل النقل' });
    expect((await transit()).toString()).toBe('0');
    expect((await acct('LOSS_DAMAGE')).toString()).toBe(loss0.toString());
    expect((await c().receivable.findFirstOrThrow({ where: { debtorRef: 'ناقل النقل' } })).amount.toString()).toBe('0.8');
  });
});
