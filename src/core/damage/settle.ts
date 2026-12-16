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
import { baseCurrency, rateFor } from '../rates/rates';
import { StockError } from '../stock/errors';
import { inTx } from '../tx';
import { countryOfStore } from '../statements/apply';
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
