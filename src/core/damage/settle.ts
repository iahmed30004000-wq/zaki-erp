/**
 * «استلمت التعويض» (02 §4.7): the money of a claim arrives in a wallet. One entry:
 *
 *     WALLET ← RECEIVABLE_COMPENSATION      (what arrived, in the wallet's currency at the day's rate)
 *     the difference to what was owed       LOSS_DAMAGE (less arrived) or INCOME_OTHER (more arrived)
 *
 * Fix 1c-3: when the wallet's currency has no rate for the day the money is still saved. The wallet line is unrated (true in its own currency),
 * and the two sides balance each in their own currency through «فرق صرف» (+owed in base, −amount in the wallet's currency); when the rate is typed
 * the rating pass rates the line and the difference lands there. The receivable is settled at once.
 *
 * The receivable ends settled; it is never edited, and a second settle is refused.
 */
import type { Prisma, PrismaClient } from '@prisma/client';
import { valueLine } from '../assembly/common';
import { audit } from '../audit/log';
import { type LineInput, post } from '../ledger/post';
import { D, ZERO, fixed } from '../money/decimal';
import { round6 } from '../money/round';
import { baseCurrency, rateFor, todayOf } from '../rates/rates';
import { StockError } from '../stock/errors';
import { inTx } from '../tx';
import { countryOfStore } from '../statements/apply';
import { OFFSET_DOC, lockPosting, offsetOf } from '../statements/offset';
import { assertAmount, assertRealDay } from '../wallets/dates';

type Client = PrismaClient | Prisma.TransactionClient;

export function settleReceivable(client: Client, input: { receivableId: string; walletId: string; amount: string; day: string }, userId: string) {
  return inTx(client, async (tx) => {
    await tx.$executeRaw`SELECT id FROM receivable WHERE id = ${input.receivableId} FOR UPDATE`;
    const r = await tx.receivable.findUnique({ where: { id: input.receivableId } });
    if (!r) throw new StockError('NOT_FOUND', 'المستحق مو موجود');
    if (r.status !== 'OPEN') throw new StockError('NOT_ALLOWED', 'هالمستحق انسدّ من قبل');
    const wallet = await tx.wallet.findUnique({ where: { id: input.walletId } });
    if (!wallet) throw new StockError('BAD_INPUT', 'اختار المحفظة اللي نزل فيها المبلغ');
    if (!wallet.isActive) throw new StockError('NOT_ALLOWED', `المحفظة «${wallet.name}» موقوفة`);
    const amount = assertAmount(input.amount, 'المبلغ اللي انقبض', { positive: true });
    const day = await assertRealDay(tx, input.day);
    const cur = await baseCurrency(tx);
    const owed = D(r.amountBase);
    const lines: LineInput[] = [
      { account: 'WALLET', amount, currencyCode: wallet.currencyCode, walletId: wallet.id, receivableId: r.id },
      { account: 'RECEIVABLE_COMPENSATION', ...(() => { const v = valueLine(owed); return { amount: `-${v.amount}`, baseAmount: `-${v.baseAmount}` }; })(), currencyCode: cur, receivableId: r.id },
    ];
    // the difference between what arrived (in base) and what was owed, written as a line of its own so the entry balances exactly
    const posted = await post(tx, { key: `receivable-settle:${r.id}`, occurredOn: day, docType: 'RECEIVABLE', docId: r.id, memo: `${r.number} — استلمنا التعويض`, createdById: userId, lines: [...lines, ...(await diffLine(tx, wallet, amount, owed, cur, day, r.id))], allowUnrated: true });
    await tx.receivable.update({ where: { id: r.id }, data: { status: 'SETTLED', settledOn: new Date(`${day}T00:00:00Z`), settledWalletId: wallet.id, settledAmount: amount, settleEntryId: posted.entry.id } });
    await audit(tx, { userId, action: 'receivable.settle', entity: 'Receivable', entityId: r.id, after: { number: r.number, walletId: wallet.id, amount } });
    const pendingRate = (await rateFor(tx, day, wallet.currencyCode)) ? null : `ما في سعر صرف لـ${wallet.currencyCode} بهاليوم: المبلغ انحفظ بعملة المحفظة، وفرق الصرف بيتكتب لما تكتب السعر من «أسعار الصرف».`;
    return { id: r.id, number: r.number, entryId: posted.entry.id, pendingRate };
  });
}

/** What the wallet got in base, against what was owed: the gap goes to a loss (we got less) or to other income (we got more). */
async function diffLine(tx: Prisma.TransactionClient, wallet: { currencyCode: string }, amount: string, owed: ReturnType<typeof D>, cur: string, day: string, receivableId: string): Promise<LineInput[]> {
  const answer = await rateFor(tx, day, wallet.currencyCode);
  if (!answer) {
    const v = valueLine(owed);
    return [
      { account: 'FX_DIFF', amount: `-${amount}`, currencyCode: wallet.currencyCode, receivableId },
      { account: 'FX_DIFF', amount: v.amount, baseAmount: v.baseAmount, currencyCode: cur, receivableId },
    ];
  }
  const gotBase = round6(D(amount).times(answer.rate));
  const gap = owed.minus(gotBase);
  if (gap.equals(ZERO)) return [];
  const v = valueLine(gap.abs());
  return gap.greaterThan(ZERO)
    ? [{ account: 'LOSS_DAMAGE', amount: v.amount, baseAmount: v.baseAmount, currencyCode: cur, receivableId }]
    : [{ account: 'INCOME_OTHER', amount: `-${v.amount}`, baseAmount: `-${v.baseAmount}`, currencyCode: cur, receivableId }];
}

/**
 * «سدّ المستحق السالب»: a correction of a statement after its approval can leave what we owe BACK to the courier (a receivable with a negative amount).
 * Paying it is one entry, the opposite of what opened it — nothing is deleted or edited:
 *
 *     RECEIVABLE_COURIER ← WALLET        (the whole amount owed back, in the receivable's own currency, out of a wallet of that same currency)
 *
 * The receivable ends settled with the wallet and the day. Only this one receivable is touched; a positive one (owed to us) is refused, a second payment is refused,
 * and no conversion is guessed (the wallet must speak the receivable's currency). Like the approval's receipts, it closes at the payment day's rate: a rate that moved since the correction leaves a small base residue on the statement's receivable (see BACKLOG «Rates at clearing»). With no rate for the day the money still moves: both lines wait for the rate together.
 */
export function payNegativeReceivable(client: Client, input: { receivableId: string; walletId: string; day: string }, userId: string) {
  return inTx(client, async (tx) => {
    await tx.$executeRaw`SELECT id FROM receivable WHERE id = ${input.receivableId} FOR UPDATE`;
    const r = await tx.receivable.findUnique({ where: { id: input.receivableId } });
    if (!r) throw new StockError('NOT_FOUND', 'المستحق مو موجود');
    if (r.status !== 'OPEN') throw new StockError('NOT_ALLOWED', 'هالمستحق انسدّ من قبل');
    if (r.kind !== 'COURIER_STATEMENT' || r.docType !== 'STATEMENT_CORRECTION' || !D(r.amount).lessThan(ZERO)) throw new StockError('NOT_ALLOWED', 'هاد مش مستحق علينا لشركة الشحن — ما في شي نسدّه من هون');
    const wallet = await tx.wallet.findUnique({ where: { id: input.walletId } });
    if (!wallet) throw new StockError('BAD_INPUT', 'اختار المحفظة اللي بينصرف منها المبلغ');
    if (!wallet.isActive) throw new StockError('NOT_ALLOWED', `المحفظة «${wallet.name}» موقوفة`);
    if (wallet.currencyCode !== r.currencyCode) throw new StockError('BAD_INPUT', `المستحق بـ${r.currencyCode} والمحفظة بـ${wallet.currencyCode} — ما بنخمّن التحويل، اختار محفظة بنفس العملة`);
    const day = await assertRealDay(tx, input.day);
    const owed = D(r.amount).abs();
    const amount = fixed(owed, 3);
    const country = r.storeId ? await countryOfStore(tx, r.storeId) : null;
    // the correction's own ledger lines were written on the STATEMENT'S receivable (`applyOrders`), so the opposite entry goes there and that balance returns to zero
    const posting = await tx.statementPosting.findUnique({ where: { id: r.docId.split(':')[0]! }, select: { receivableId: true } });
    if (!posting?.receivableId) throw new StockError('NOT_FOUND', 'كشف هالتصحيح مو عندنا — ما بنقدر نسدّ المستحق');
    const tag = posting.receivableId;
    const dims = { ...(r.storeId ? { storeId: r.storeId } : {}), ...(country ? { countryId: country } : {}) };
    const posted = await post(tx, {
      key: `receivable-pay-negative:${r.id}`, occurredOn: day, docType: 'RECEIVABLE', docId: r.id, memo: `${r.number} — سدّينا لشركة الشحن`, createdById: userId, allowUnrated: true,
      lines: [
        { account: 'RECEIVABLE_COURIER', amount, currencyCode: r.currencyCode, receivableId: tag, ...dims },
        { account: 'WALLET', amount: `-${amount}`, currencyCode: wallet.currencyCode, walletId: wallet.id, receivableId: tag, ...dims },
      ],
    });
    await tx.receivable.update({ where: { id: r.id }, data: { status: 'SETTLED', settledOn: new Date(`${day}T00:00:00Z`), settledWalletId: wallet.id, settledAmount: amount, settleEntryId: posted.entry.id } });
    await audit(tx, { userId, action: 'receivable.pay_negative', entity: 'Receivable', entityId: r.id, after: { number: r.number, walletId: wallet.id, amount } });
    const pendingRate = (await rateFor(tx, day, wallet.currencyCode)) ? null : `ما في سعر صرف لـ${wallet.currencyCode} بهاليوم: المبلغ انحفظ بعملة المحفظة، وبيتسعّر أول ما ينكتب السعر.`;
    return { id: r.id, number: r.number, entryId: posted.entry.id, pendingRate };
  });
}

/**
 * «اخصمه من كشف جاي» (decision 9 of 26/12): what we owe back to a courier is taken off one of its next statements, by the owner's press, never by itself.
 * One entry moves the amount from the old statement's receivable to the new one's, in the same currency:
 *
 *     RECEIVABLE_COURIER (old statement) ← RECEIVABLE_COURIER (next statement)
 *
 * The negative receivable ends settled with no wallet. The next statement expects that much less: when it is approved, the gap is what was owed less what
 * arrived less what was taken off (`offsetOf`). Only a statement of the same courier and currency, matched and not yet approved, with room for the amount.
 */
export function offsetNegativeReceivable(client: Client, input: { receivableId: string; postingId: string }, userId: string) {
  return inTx(client, async (tx) => {
    await tx.$executeRaw`SELECT id FROM receivable WHERE id = ${input.receivableId} FOR UPDATE`;
    const r = await tx.receivable.findUnique({ where: { id: input.receivableId } });
    if (!r) throw new StockError('NOT_FOUND', 'المستحق مو موجود');
    if (r.status !== 'OPEN') throw new StockError('NOT_ALLOWED', 'هالمستحق انسدّ من قبل');
    if (r.kind !== 'COURIER_STATEMENT' || r.docType !== 'STATEMENT_CORRECTION' || !D(r.amount).lessThan(ZERO)) throw new StockError('NOT_ALLOWED', 'هاد مش مستحق علينا لشركة الشحن — ما في شي نخصمه');
    const exists = await tx.statementPosting.findUnique({ where: { id: input.postingId }, select: { id: true } });
    if (!exists) throw new StockError('NOT_FOUND', 'اختار الكشف اللي بدك تخصم منه');
    const next = await lockPosting(tx, exists.id);
    if (!next.receivableId) throw new StockError('NOT_FOUND', 'اختار الكشف اللي بدك تخصم منه');
    if (next.state !== 'MATCHED') throw new StockError('NOT_ALLOWED', 'هالكشف انوافق عليه — اختار كشف لسا ما انقبض');
    if (next.currencyCode !== r.currencyCode) throw new StockError('BAD_INPUT', `المستحق بـ${r.currencyCode} والكشف بـ${next.currencyCode} — ما بنخمّن التحويل`);
    const own = await tx.statementPosting.findUnique({ where: { id: r.docId.split(':')[0]! }, select: { id: true, receivableId: true, courierCode: true, storeId: true } });
    if (!own?.receivableId) throw new StockError('NOT_FOUND', 'كشف هالتصحيح مو عندنا — ما بنقدر نخصم المستحق');
    // the same courier (by its code, never its display name) and the same store: a balance never moves to another courier or another store's books
    if (next.courierCode !== own.courierCode || next.storeId !== own.storeId) throw new StockError('BAD_INPUT', `هالكشف مو لنفس شركة الشحن ونفس المتجر — المستحق لـ«${r.debtorRef}»`);
    const owed = D(r.amount).abs();
    const room = D(next.total).minus(await offsetOf(tx, next));
    if (owed.greaterThan(room)) throw new StockError('NOT_ALLOWED', `الكشف ما بيساع: ضايل فيه ${fixed(room, 3)} ${next.currencyCode} والمستحق ${fixed(owed, 3)}`);
    const amount = fixed(owed, 3);
    const day = await todayOf(tx);
    const oldCountry = r.storeId ? await countryOfStore(tx, r.storeId) : null;
    const newCountry = await countryOfStore(tx, next.storeId);
    const posted = await post(tx, {
      key: `receivable-offset:${r.id}`, occurredOn: day, docType: OFFSET_DOC, docId: next.id, memo: `${r.number} — انخصم من كشف ${next.courierName} (${next.omsStatementId})`, createdById: userId,
      lines: [
        { account: 'RECEIVABLE_COURIER', amount, currencyCode: r.currencyCode, receivableId: own.receivableId, ...(r.storeId ? { storeId: r.storeId } : {}), ...(oldCountry ? { countryId: oldCountry } : {}) },
        { account: 'RECEIVABLE_COURIER', amount: `-${amount}`, currencyCode: next.currencyCode, receivableId: next.receivableId, storeId: next.storeId, ...(newCountry ? { countryId: newCountry } : {}) },
      ],
    });
    await tx.receivable.update({ where: { id: r.id }, data: { status: 'SETTLED', settledOn: new Date(`${day}T00:00:00Z`), settledWalletId: null, settledAmount: amount, settleEntryId: posted.entry.id } });
    // the next statement's receivable shows what is still expected from it, as every other change to an open statement does (`syncReceivable`)
    const credit = posted.entry.lines.find((l) => l.receivableId === next.receivableId && D(l.amount).lessThan(ZERO))!;
    const nr = await tx.receivable.findUniqueOrThrow({ where: { id: next.receivableId } });
    await tx.receivable.update({ where: { id: nr.id }, data: { amount: fixed(D(nr.amount).minus(owed), 3), amountBase: fixed(D(nr.amountBase).plus(D(credit.amountBase!)), 6) } });
    await audit(tx, { userId, action: 'receivable.offset', entity: 'Receivable', entityId: r.id, after: { number: r.number, postingId: next.id, statement: next.omsStatementId, amount } });
    return { id: r.id, number: r.number, entryId: posted.entry.id };
  });
}

/** The statements a negative receivable can be taken off: same courier and currency, matched and not approved, newest first. */
export async function offsetTargets(client: Client, receivableId: string) {
  const r = await client.receivable.findUnique({ where: { id: receivableId } });
  if (!r) return [];
  const own = await client.statementPosting.findUnique({ where: { id: r.docId.split(':')[0]! }, select: { id: true, courierCode: true, storeId: true } });
  if (!own) return [];
  const owed = D(r.amount).abs();
  const rows = await client.statementPosting.findMany({ where: { state: 'MATCHED', courierCode: own.courierCode, storeId: own.storeId, currencyCode: r.currencyCode, receivableId: { not: null }, id: { not: own.id } }, orderBy: { matchedOn: 'desc' }, take: 20 });
  const all = await Promise.all(rows.map(async (p) => ({ id: p.id, statement: p.omsStatementId, matchedOn: p.matchedOn.toISOString().slice(0, 10), room: D(p.total).minus(await offsetOf(client, p)), currencyCode: p.currencyCode })));
  return all.filter((t) => t.room.greaterThanOrEqualTo(owed)).map((t) => ({ ...t, room: fixed(t.room, 3) }));
}
