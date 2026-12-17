import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { approveSheet, setUnitCosts } from '@/core/counts/approve';
import { openSheet } from '@/core/counts/open';
import { submitSheet } from '@/core/counts/submit';
import { sheetForApprover, sheetForCounter } from '@/core/counts/view';
import { voidSheet } from '@/core/counts/void';
import { addCountItem, removeCountItem, writeCounts } from '@/core/counts/write';
import { addVariant, createItem } from '@/core/items/items';
import { D } from '@/core/money/decimal';
import { todayOf } from '@/core/rates/rates';
import { receiveBatch } from '@/core/stock/receive';
import { createWallet } from '@/core/wallets/wallets';
import { hasDb, makeDb } from '../helpers/tempdb';

vi.stubEnv('ENCRYPTION_KEY', 'ab'.repeat(32));

describe.runIf(hasDb)('counts: a blind sheet, a second hand, shortage and surplus, the opening count (real Postgres)', () => {
  let h: NonNullable<Awaited<ReturnType<typeof makeDb>>>;
  let today = '';
  let wh = '', wh2 = '', wh3 = '', usd = '', goods = '';
  const c = () => h.client;
  const counter = 'counter-1';
  const other = 'counter-2';
  const approver = 'approver-1';
  const refuse = async (p: Promise<unknown>, part: string) => {
    const e = await p.then(() => null, (x: unknown) => x as Error);
    expect(e, `expected a refusal containing «${part}»`).not.toBeNull();
    expect(String(e!.message)).toContain(part);
  };
  const prod = async (name: string, variants = false) => (await createItem(c(), { name, kind: 'PRODUCT', sourcing: 'READY', ...(variants ? { hasVariants: true } : {}) } as never, counter)).id;
  const buy = (itemId: string, warehouseId: string, qty: string, amount: string | null, variants?: { itemVariantId: string; qty: string }[]) =>
    receiveBatch(c(), { itemId, warehouseId, day: today, qty, variants, costLines: amount ? [{ costTypeId: goods, amount, walletId: usd }] : [], noPrice: !amount, proofNote: 'فاتورة ورقية' }, counter);
  const acct = async (account: string) => D((await c().journalLine.aggregate({ where: { account }, _sum: { amountBase: true } }))._sum.amountBase ?? '0');
  const stock = async () => (await acct('STOCK_MATERIALS')).plus(await acct('STOCK_FINISHED'));
  const lineOf = <L extends { id: string; name: string; variantLabel: string | null }>(sheet: { lines: L[] }, name: string, variant?: string) => sheet.lines.find((l) => l.name === name && (variant === undefined || l.variantLabel === variant))!;

  beforeAll(async () => {
    h = (await makeDb())!;
    today = await todayOf(c());
    const country = (await c().country.create({ data: { code: 'XC', name: 'بلد الجرد', currencyCode: 'USD', minorUnit: 2, timezone: 'UTC' } })).id;
    wh = (await c().warehouse.create({ data: { countryId: country, name: 'مخزن الجرد' } })).id;
    wh2 = (await c().warehouse.create({ data: { countryId: country, name: 'مخزن الافتتاح' } })).id;
    wh3 = (await c().warehouse.create({ data: { countryId: country, name: 'مخزن بلا سعر' } })).id;
    usd = (await createWallet(c(), { name: 'دولار الجرد', currencyCode: 'USD', kind: 'BANK', countryId: country, storeIds: [] }, counter)).id;
    goods = (await c().costType.create({ data: { name: 'بضاعة', sortOrder: 90 } })).id;
  }, 60_000);
  afterAll(async () => h?.drop());

  it('a blind sheet: the counter’s view has no expected figure; shortage 2 → a LOSS damage at FIFO cost; surplus 1 → an ADJUSTMENT batch at the last unit cost; another hand approves', async () => {
    const p = await prod('منتج الجرد أ');
    const q = await prod('منتج الجرد ب');
    await buy(p, wh, '10', '4'); // 0.4 each
    await buy(q, wh, '5', '5'); // 1.0 each
    const { id, lines } = await openSheet(c(), { warehouseId: wh, mode: 'REGULAR' }, counter);
    expect(lines).toBe(2);
    await refuse(openSheet(c(), { warehouseId: wh, mode: 'REGULAR' }, other), 'في ورقة جرد مفتوحة');
    const view = (await sheetForCounter(c(), id))!;
    expect(JSON.stringify(view)).not.toMatch(/expected|valueBase|unitCost|cost/i);
    expect(Object.keys(view.lines[0]!).sort()).toEqual(['counted', 'id', 'name', 'removable', 'unitName', 'variantLabel']);
    await refuse(submitSheet(c(), id, counter), 'بدون عدد');
    await writeCounts(c(), { sheetId: id, entries: [{ lineId: lineOf(view, 'منتج الجرد أ').id, counted: '8' }, { lineId: lineOf(view, 'منتج الجرد ب').id, counted: '6' }] }, counter);
    await submitSheet(c(), id, counter);
    await refuse(writeCounts(c(), { sheetId: id, entries: [{ lineId: lineOf(view, 'منتج الجرد أ').id, counted: '9' }] }, counter), 'انقدّمت');
    await expect(c().$executeRaw`UPDATE count_line SET counted = 9 WHERE id = ${lineOf(view, 'منتج الجرد أ').id}`).rejects.toThrow();
    await expect(c().$executeRaw`UPDATE count_line SET expected = 99 WHERE id = ${lineOf(view, 'منتج الجرد أ').id}`).rejects.toThrow();
    // the approver sees expected, the difference and (with the cost key) its value; the counter does not
    const review = (await sheetForApprover(c(), id, { withCost: true, userId: approver }))!;
    const rp = review.lines.find((l) => l.name === 'منتج الجرد أ')!;
    expect([rp.expected, rp.counted, rp.diff, rp.value]).toEqual(['10.000', '8.000', '-2.000', '-0.800000']);
    expect((await sheetForApprover(c(), id, { withCost: false, userId: approver }))!.lines.every((l) => l.value === null)).toBe(true);
    expect((await sheetForApprover(c(), id, { withCost: true, userId: counter }))!.blocked).toBe(true);
    // two hands
    await refuse(approveSheet(c(), id, counter), 'لازم شخص ثاني');
    await expect(c().$executeRaw`UPDATE count_sheet SET status = 'APPROVED', "decidedById" = ${counter}, "decidedAt" = now() WHERE id = ${id}`).rejects.toThrow();
    const stock0 = await stock();
    const loss0 = await acct('LOSS_DAMAGE');
    const income0 = await acct('INCOME_OTHER');
    const done = await approveSheet(c(), id, approver);
    expect(done.applied).toBe(2);
    expect((await acct('LOSS_DAMAGE')).minus(loss0).toString()).toBe('0.8');
    expect((await acct('INCOME_OTHER')).minus(income0).toString()).toBe('-1');
    expect((await stock()).minus(stock0).toString()).toBe('0.2'); // −0.8 shortage, +1.0 surplus
    const pb = await c().batch.findFirstOrThrow({ where: { itemId: p, warehouseId: wh } });
    expect([pb.qtyOnHand.toString(), pb.valueBase.toString()]).toEqual(['8', '3.2']);
    const adj = await c().batch.findFirstOrThrow({ where: { itemId: q, kind: 'ADJUSTMENT' } });
    expect([adj.qtyIn.toString(), adj.valueBase.toString(), adj.costPending]).toEqual(['1', '1', false]);
    const damage = await c().damageOrder.findFirstOrThrow({ where: { itemId: p, note: { startsWith: 'جرد' } } });
    expect([damage.status, damage.outcome, damage.requestedById, damage.decidedById, damage.qty.toString()]).toEqual(['APPROVED', 'LOSS', counter, approver, '2']);
    const sheet = await c().countSheet.findUniqueOrThrow({ where: { id } });
    expect(sheet.status).toBe('APPROVED');
    await refuse(approveSheet(c(), id, approver), 'مو بانتظار');
  });

  it('a surplus of an item that never had a price enters without a price (outside capital until priced)', async () => {
    const p = await prod('منتج بلا تاريخ سعر');
    await buy(p, wh3, '3', null);
    const { id } = await openSheet(c(), { warehouseId: wh3, mode: 'REGULAR' }, counter);
    const v = (await sheetForCounter(c(), id))!;
    await writeCounts(c(), { sheetId: id, entries: [{ lineId: v.lines[0]!.id, counted: '5' }] }, counter);
    await submitSheet(c(), id, counter);
    const stock0 = await stock();
    await approveSheet(c(), id, approver);
    const adj = await c().batch.findFirstOrThrow({ where: { itemId: p, kind: 'ADJUSTMENT' } });
    expect([adj.qtyIn.toString(), adj.valueBase.toString(), adj.costPending]).toEqual(['2', '0', true]);
    expect((await stock()).toString()).toBe(stock0.toString());
  });

  it('colours and sizes: one line each; an item found that the books did not list is added; a void ends the sheet', async () => {
    const p = await prod('منتج الجرد بألوان', true);
    const v = await Promise.all(['أحمر', 'أزرق'].map((l) => addVariant(c(), p, l, [l], counter)));
    await buy(p, wh2, '10', '10', [{ itemVariantId: v[0]!.id, qty: '6' }, { itemVariantId: v[1]!.id, qty: '4' }]);
    const { id, lines } = await openSheet(c(), { warehouseId: wh2, mode: 'REGULAR' }, counter);
    expect(lines).toBe(2);
    const found = await prod('منتج لقيته');
    expect((await addCountItem(c(), { sheetId: id, itemId: found }, counter)).added).toBe(1);
    await refuse(addCountItem(c(), { sheetId: id, itemId: found }, counter), 'موجود بالورقة');
    const view = (await sheetForCounter(c(), id))!;
    expect(view.lines.map((l) => l.variantLabel).filter(Boolean).sort()).toEqual(['أحمر', 'أزرق']);
    await voidSheet(c(), { sheetId: id, reason: 'فتحناها بالغلط', canDecide: false }, counter);
    expect((await c().countSheet.findUniqueOrThrow({ where: { id } })).status).toBe('VOIDED');
    await refuse(voidSheet(c(), { sheetId: id, reason: 'مرة ثانية', canDecide: false }, counter), 'انحسمت');
    const mine = await openSheet(c(), { warehouseId: wh2, mode: 'REGULAR' }, counter);
    await refuse(voidSheet(c(), { sheetId: mine.id, reason: 'مو إلي', canDecide: false }, other), 'ورقتك إنت');
    await voidSheet(c(), { sheetId: mine.id, reason: 'الموافِق بيلغي', canDecide: true }, approver);
    await refuse(writeCounts(c(), { sheetId: id, entries: [] }, counter), 'انقدّمت');
  });

  it('the opening count: three items become three OPENING batches at the approver’s costs and capital rises by their value; a zero cost needs a reason', async () => {
    const [a, b, d] = await Promise.all([prod('افتتاحي أ'), prod('افتتاحي ب'), prod('افتتاحي ج')]);
    const old = new Date(Date.now() - 30 * 86_400_000).toISOString().slice(0, 10);
    const { id, lines } = await openSheet(c(), { warehouseId: wh2, mode: 'OPENING', ageDay: old }, counter);
    expect(lines).toBe(0);
    for (const x of [a, b, d]) await addCountItem(c(), { sheetId: id, itemId: x }, counter);
    const view = (await sheetForCounter(c(), id))!;
    await writeCounts(c(), { sheetId: id, entries: [{ lineId: lineOf(view, 'افتتاحي أ').id, counted: '10' }, { lineId: lineOf(view, 'افتتاحي ب').id, counted: '5' }, { lineId: lineOf(view, 'افتتاحي ج').id, counted: '2' }] }, counter);
    await submitSheet(c(), id, counter);
    await refuse(setUnitCosts(c(), { sheetId: id, costs: [] }, counter), 'لازم شخص ثاني');
    await refuse(approveSheet(c(), id, approver), 'اكتب سعر القطعة');
    const rv = (await sheetForApprover(c(), id, { withCost: true, userId: approver }))!;
    await setUnitCosts(c(), { sheetId: id, costs: [{ lineId: lineOf(rv, 'افتتاحي أ').id, unitCost: '0.5' }, { lineId: lineOf(rv, 'افتتاحي ب').id, unitCost: '2' }, { lineId: lineOf(rv, 'افتتاحي ج').id, unitCost: '0' }] }, approver);
    await refuse(approveSheet(c(), id, approver), 'صفر — اكتب ليش');
    await setUnitCosts(c(), { sheetId: id, costs: [{ lineId: lineOf(rv, 'افتتاحي ج').id, unitCost: '0', costNote: 'عيّنة مجانية من المورّد' }] }, approver);
    expect((await sheetForApprover(c(), id, { withCost: true, userId: approver }))!.net).toBe('15.000000');
    const stock0 = await stock();
    const open0 = await acct('EQUITY_OPENING');
    await approveSheet(c(), id, approver);
    expect((await stock()).minus(stock0).toString()).toBe('15'); // 10 × 0.5 + 5 × 2 + 2 × 0
    expect((await acct('EQUITY_OPENING')).minus(open0).toString()).toBe('-15');
    const bs = await c().batch.findMany({ where: { kind: 'OPENING', warehouseId: wh2 }, orderBy: { number: 'asc' } });
    expect(bs).toHaveLength(3);
    expect(bs.every((x) => x.fifoAt.toISOString().slice(0, 10) === old)).toBe(true);
    expect(bs.map((x) => x.valueBase.toString()).sort()).toEqual(['0', '10', '5']);
  });
  it('«شيل»: an item found by mistake comes off the sheet; the listed lines never do; nothing after the books\' figure is frozen', async () => {
    const country = (await c().warehouse.findUniqueOrThrow({ where: { id: wh } })).countryId;
    const w = (await c().warehouse.create({ data: { countryId: country, name: 'مخزن الشيل' } })).id;
    const listed = await prod('منتج مسجّل');
    const found = await prod('منتج لقيتو بالغلط');
    await buy(listed, w, '4', '4');
    const { id } = await openSheet(c(), { warehouseId: w, mode: 'REGULAR' }, counter);
    await addCountItem(c(), { sheetId: id, itemId: found }, counter);
    const view = (await sheetForCounter(c(), id))!;
    const listedLine = lineOf(view, 'منتج مسجّل')!, foundLine = lineOf(view, 'منتج لقيتو بالغلط')!;
    // the opening wrote the listed lines in one go; a line made just after is «by hand» only once it is older than the sheet by the margin — the test moves the found line a minute on
    await c().countLine.update({ where: { id: foundLine.id }, data: { createdAt: new Date(Date.now() + 60_000) } });
    const aged = (await sheetForCounter(c(), id))!;
    expect([lineOf(aged, 'منتج مسجّل')!.removable, lineOf(aged, 'منتج لقيتو بالغلط')!.removable]).toEqual([false, true]);
    await refuse(removeCountItem(c(), { sheetId: id, lineId: listedLine.id }, counter), 'قائمة الورقة الأصلية');
    expect((await removeCountItem(c(), { sheetId: id, lineId: foundLine.id }, counter)).removed).toBe(1);
    expect((await sheetForCounter(c(), id))!.lines.map((l) => l.name)).toEqual(['منتج مسجّل']);
    await refuse(removeCountItem(c(), { sheetId: id, lineId: foundLine.id }, counter), 'مو موجود');
    await writeCounts(c(), { sheetId: id, entries: [{ lineId: listedLine.id, counted: '4' }] }, counter);
    await submitSheet(c(), id, counter);
    await refuse(removeCountItem(c(), { sheetId: id, lineId: listedLine.id }, counter), 'انقدّمت');
  });
});
