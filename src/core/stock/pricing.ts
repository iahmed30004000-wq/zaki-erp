/**
 * Pricing a batch received «بدون سعر», and correcting a price afterwards (ported rule: Workspace `correctLotPrice`, `MaterialPriceCorrection`).
 *
 *   · the FIRST price is written once (`priceBatch`): cost lines like a purchase's. A second «first price» is refused;
 *   · every later change is a NUMBERED correction (`correctPrice`) with a reason: a signed amount paid from (or back into) a wallet. Row after row; nothing is edited.
 *
 * A price reaches what is LEFT of the batch. The share that belongs to units that already left is not pushed into their finished costs (an order already
 * finished keeps the cost it was frozen with): it is booked as a visible price difference (`EXPENSE ← STOCK`, the expense type named by the setting
 * `stock.priceDifferenceType`), so the wallet, the stock account and the profit all stay true. Open assembly orders are re-priced by the assembly step.
 */
import type { Batch, Prisma, PrismaClient } from '@prisma/client';
import { audit } from '../audit/log';
import { type LineInput, post } from '../ledger/post';
import { baseOf } from '../ledger/unrated';
import { type Dec, D, ZERO, fixed, sum } from '../money/decimal';
import { round3 } from '../money/round';
import { baseCurrency } from '../rates/rates';
import { getSetting } from '../settings/settings';
import { inTx } from '../tx';
import { assertRealDay } from '../wallets/dates';
import { type CostLineInput, postCostLine, stockAccount } from './cost-lines';
import { StockError } from './errors';
import { takeValue } from './fifo';
import { repriceAssemblyPulls } from '../assembly/reprice';
import { valueShippedLots } from './late-lots';
import { momentOf } from './receive';
import { writeMove } from './moves';

type Client = PrismaClient | Prisma.TransactionClient;
const clean = (t: string | undefined | null) => (t ?? '').trim().replace(/\s+/g, ' ');

/** Moves `share` (signed, base currency, three places) of a batch's price from the stock account to the price-difference expense. */
export async function bookDifference(tx: Prisma.TransactionClient, a: { batch: { id: string; itemId: string; warehouseId: string; number: string }; itemKind: string; share: Dec; day: string; key: string; userId: string | null }) {
  if (a.share.isZero()) return;
  const name = await getSetting(tx, 'stock.priceDifferenceType');
  const type = await tx.expenseType.findFirst({ where: { name, isActive: true } });
  if (!type) throw new StockError('BAD_INPUT', `ما في نوع مصروف اسمه «${name}» — أضفه من «أنواع المصاريف»`);
  const cur = await baseCurrency(tx);
  const dims = { itemId: a.batch.itemId, batchId: a.batch.id, warehouseId: a.batch.warehouseId };
  const lines: LineInput[] = [
    { account: 'EXPENSE', amount: fixed(a.share, 3), currencyCode: cur, expenseTypeId: type.id, ...dims },
    { account: stockAccount(a.itemKind), amount: fixed(a.share.negated(), 3), currencyCode: cur, ...dims },
  ];
  await post(tx, { key: a.key, occurredOn: a.day, docType: 'BATCH', docId: a.batch.id, memo: `${a.batch.number} — فرق سعر على قطع طلعت`, createdById: a.userId, lines });
}

/** The whole cost of a batch as it stands: its cost lines, plus what every correction added. */
export async function totalOf(client: Client, batchId: string): Promise<Dec> {
  const [lines, corrections] = await Promise.all([client.batchCostLine.findMany({ where: { batchId } }), client.batchPriceCorrection.findMany({ where: { batchId } })]);
  return sum([...lines.map((l) => baseOf(l).plus(D(l.commissionBase ?? '0'))), ...corrections.map((c) => D(c.deltaBase))]);
}

/**
 * The first price of a batch is known (typed lines, or — Fix 1e — rated at last): what is left carries its share; the share of units that already left is booked as a
 * price difference, never pushed into a finished cost; units an assembly order took while the lot had no price carry their share into that order. Then the batch is
 * priced once (`costPending` off), the first correction row and the PRICED move are written.
 */
export async function settleFirstPrice(tx: Prisma.TransactionClient, a: { batch: Batch; item: { kind: string }; total: Dec; day: string; userId: string | null }): Promise<{ used: Dec; left: Dec }> {
  const { batch, total, day, userId } = a;
  const used = round3(total.minus(takeValue(total, batch.qtyIn, batch.qtyOnHand)));
  const toOrders = await repriceAssemblyPulls(tx, { batch, total, day, userId, book: bookDifference });
  await bookDifference(tx, { batch, itemKind: a.item.kind, share: used.minus(toOrders), day, key: `batch-price-diff:${batch.id}:1`, userId });
  await valueShippedLots(tx, { batch, total, booked: used.minus(toOrders), day, userId }); // returns what it moved (the post is its own record)
  const left = total.minus(used);
  await tx.batch.update({ where: { id: batch.id }, data: { valueBase: fixed(left, 6), costPending: false } });
  await tx.batchPriceCorrection.create({ data: { batchId: batch.id, seq: 1, totalBase: fixed(total, 6), deltaBase: '0', reason: 'السعر الأول', createdById: userId } });
  await writeMove(tx, { at: await momentOf(tx, day), warehouseId: batch.warehouseId, itemId: batch.itemId, batchId: batch.id, type: 'PRICED', qty: '0', valueBase: left, docType: 'BATCH', docId: batch.id, key: `priced:${batch.id}`, userId });
  return { used, left };
}

/** The first price of a batch received «بدون سعر». Written once. */
export function priceBatch(client: Client, input: { batchId: string; lines: CostLineInput[]; day: string }, userId: string | null) {
  return inTx(client, async (tx) => {
    await tx.$executeRaw`SELECT id FROM batch WHERE id = ${input.batchId} FOR UPDATE`;
    const batch = await tx.batch.findUnique({ where: { id: input.batchId } });
    if (!batch) throw new StockError('NOT_FOUND', 'الدفعة مو موجودة');
    if (!batch.costPending) throw new StockError('NOT_ALLOWED', 'الدفعة مسعّرة من قبل — لتغيير سعرها استعمل «تصحيح السعر»');
    if (input.lines.length === 0) throw new StockError('BAD_INPUT', 'أضف كلفة وحدة على الأقل');
    // Fix 1b: a batch received with a cost line that has no rate yet is not «بدون سعر» — its price is written, it waits for the exchange rate (the rating pass), and a second price would count it twice
    if (await tx.batchCostLine.findFirst({ where: { batchId: batch.id }, select: { id: true } })) throw new StockError('NOT_ALLOWED', 'سعر الدفعة مكتوب وبينتظر سعر الصرف — اكتب سعر الصرف من «أسعار الصرف» وبعدها بيتحسب سعرها');
    const item = await tx.item.findUniqueOrThrow({ where: { id: batch.itemId } });
    const day = await assertRealDay(tx, input.day);
    let total: Dec = ZERO;
    for (const line of input.lines) {
      const p = await postCostLine(tx, { batchId: batch.id, itemKind: item.kind, itemId: item.id, warehouseId: batch.warehouseId, day, line, appliesTo: 'ALL_UNITS', userId, memo: `${batch.number} — السعر الأول` });
      total = total.plus(p.amountBase).plus(p.commissionBase);
    }
    const { used, left } = await settleFirstPrice(tx, { batch, item, total, day, userId });
    await audit(tx, { userId, action: 'batch.price', entity: 'Batch', entityId: batch.id, after: { total: fixed(total, 6), left: fixed(left, 6), usedShare: fixed(used, 3), day } });
    return { batchId: batch.id, total: fixed(total, 6), valueBase: fixed(left, 6) };
  });
}

/** A numbered correction of a price, with its reason: a signed amount in the wallet's currency (+ it cost more, − it cost less / came back). */
export function correctPrice(client: Client, input: { batchId: string; walletId: string; amount: string; reason: string; day: string }, userId: string | null) {
  return inTx(client, async (tx) => {
    if (!clean(input.reason)) throw new StockError('BAD_INPUT', 'اكتب سبب التصحيح');
    const typed = input.amount.trim().replace(/[\u0660-\u0669]/g, (c) => String(c.charCodeAt(0) - 0x0660)).replace(/,/g, '');
    if (!/^-?\d+(\.\d{1,3})?$/.test(typed) || D(typed).isZero()) throw new StockError('BAD_INPUT', 'اكتب الفرق: رقم بحد أقصى ثلاث منازل، موجب لو كلّفت أكتر وسالب لو كلّفت أقل');
    await tx.$executeRaw`SELECT id FROM batch WHERE id = ${input.batchId} FOR UPDATE`;
    const batch = await tx.batch.findUnique({ where: { id: input.batchId } });
    if (!batch) throw new StockError('NOT_FOUND', 'الدفعة مو موجودة');
    if (batch.costPending) throw new StockError('NOT_ALLOWED', 'الدفعة بدون سعر — اكتب سعرها الأول');
    const wallet = await tx.wallet.findUnique({ where: { id: input.walletId } });
    if (!wallet) throw new StockError('BAD_INPUT', 'اختار المحفظة');
    if (!wallet.isActive) throw new StockError('NOT_ALLOWED', 'المحفظة موقوفة');
    const item = await tx.item.findUniqueOrThrow({ where: { id: batch.itemId } });
    const day = await assertRealDay(tx, input.day);

    const amount = D(typed);
    const dims = { itemId: batch.itemId, batchId: batch.id, warehouseId: batch.warehouseId };
    const seq = ((await tx.batchPriceCorrection.aggregate({ where: { batchId: batch.id }, _max: { seq: true } }))._max.seq ?? 0) + 1;
    const stock = stockAccount(item.kind);
    const { entry } = await post(tx, {
      key: `batch-correct:${batch.id}:${seq}`, occurredOn: day, docType: 'BATCH', docId: batch.id, memo: `${batch.number} — تصحيح سعر ${seq}: ${clean(input.reason)}`, createdById: userId,
      lines: [
        { account: stock, amount: fixed(amount, 3), currencyCode: wallet.currencyCode, ...dims },
        { account: 'WALLET', amount: fixed(amount.negated(), 3), currencyCode: wallet.currencyCode, walletId: wallet.id, ...dims },
      ],
    });
    const delta = D(entry.lines.find((l) => l.account === stock)!.amountBase);
    const used = D(batch.qtyIn).minus(D(batch.qtyOnHand));
    const usedShare = round3(delta.times(used).dividedBy(D(batch.qtyIn)));
    const leftDelta = delta.minus(usedShare);
    const prevTotal = await totalOf(tx, batch.id);
    const newTotal = prevTotal.plus(delta);
    if (newTotal.isNegative() || D(batch.valueBase).plus(leftDelta).isNegative()) throw new StockError('BAD_INPUT', 'التصحيح بينزّل سعر الدفعة تحت الصفر');
    await bookDifference(tx, { batch, itemKind: item.kind, share: usedShare, day, key: `batch-price-diff:${batch.id}:${seq}`, userId });
    await tx.batch.update({ where: { id: batch.id }, data: { valueBase: fixed(D(batch.valueBase).plus(leftDelta), 6) } });
    await tx.batchPriceCorrection.create({ data: { batchId: batch.id, seq, totalBase: fixed(newTotal, 6), deltaBase: fixed(delta, 6), reason: clean(input.reason), createdById: userId } });
    await writeMove(tx, { at: await momentOf(tx, day), warehouseId: batch.warehouseId, itemId: batch.itemId, batchId: batch.id, type: 'PRICE_CORRECTED', qty: '0', valueBase: leftDelta, docType: 'BATCH', docId: batch.id, key: `corrected:${batch.id}:${seq}`, userId });
    await audit(tx, { userId, action: 'batch.correct_price', entity: 'Batch', entityId: batch.id, after: { seq, delta: fixed(delta, 6), reason: clean(input.reason), usedShare: fixed(usedShare, 3), day } });
    return { batchId: batch.id, seq, total: fixed(newTotal, 6), valueBase: fixed(D(batch.valueBase).plus(leftDelta), 6) };
  });
}
