/**
 * `statement.approved`: the receipts cover the statement (or the gap carries a reason). Each receipt lands in the wallet the order system's user picked:
 * `WALLET ← RECEIVABLE_COURIER`, and the statement's receivable closes. A gap (what was owed less what arrived) is written off as the expense «فرق تحصيل»
 * (`EXPENSE ← RECEIVABLE_COURIER`), or booked as other income when more arrived. A statement never announced as matched (today's gate in the order system)
 * is booked first, from the same payload, when it carries its orders; otherwise it waits («stuck») and the owner sees why.
 */
import type { Prisma } from '@prisma/client';
import { z } from 'zod';
import { type LineInput, post } from '../ledger/post';
import type { HandlerInput } from '../links/inbox';
import { D, ZERO, fixed } from '../money/decimal';
import { todayOf } from '../rates/rates';
import { getSetting } from '../settings/settings';
import { StockError } from '../stock/errors';
import { assertRealDay } from '../wallets/dates';
import { countryOfStore } from './apply';
import { clearAtBookedRate } from './fx-clear';
import { type Matched, bookMatched, matchedSchema } from './on-matched';
import { lockPosting, offsetTotals } from './offset';
import { nextNumber } from '../damage/common';
import { round6 } from '../money/round';

const approvedSchema = z
  .object({
    statement_id: z.string().min(1),
    receipts: z.array(z.object({ receipt_id: z.string().min(1), wallet_id: z.string().min(1), amount: z.string().regex(/^\d+(\.\d+)?$/), currency: z.string().min(1), occurred_on: z.string().min(8) })),
    gap: z.string().optional(),
    gap_explanation_code: z.string().nullable().optional(),
  })
  .passthrough();

export async function onApproved(tx: Prisma.TransactionClient, ev: HandlerInput): Promise<void> {
  const d = approvedSchema.parse(ev.data);
  let posting = await tx.statementPosting.findUnique({ where: { omsStatementId: d.statement_id } });
  if (!posting) {
    const full = matchedSchema.safeParse({ ...(ev.data as object), total: (ev.data as { total?: string }).total ?? '0' });
    if (!full.success || !(ev.data as { orders?: unknown }).orders) throw new StockError('NOT_FOUND', `الكشف ${d.statement_id} انوافق عليه وما انعلن مطابق ولا إجانا فيه أرقام طلباته — ما بنسجّل فلوسه لحاله`);
    posting = await bookMatched(tx, withTotal(full.data), `${ev.key}:matched`);
  }
  // an offset pressed by the owner on this statement («اخصمه من كشف جاي») and this approval wait for each other; read it again once locked
  posting = await lockPosting(tx, posting.id);
  if (posting.state === 'APPROVED') {
    const seen = new Set((await tx.statementReceipt.findMany({ where: { postingId: posting.id }, select: { omsReceiptId: true } })).map((r) => r.omsReceiptId));
    if (d.receipts.every((r) => seen.has(r.receipt_id))) return;
    throw new StockError('NOT_ALLOWED', 'الكشف انسدّ من قبل وإجا إيصال جديد عليه — بيستنى قرارك');
  }
  const cur = posting.currencyCode;
  const today = await todayOf(tx);
  const country = await countryOfStore(tx, posting.storeId);
  let received = ZERO;
  let firstWallet: string | null = null;
  let lastEntry: string | null = null;
  for (const r of d.receipts) {
    const wallet = await tx.wallet.findUnique({ where: { id: r.wallet_id } });
    if (!wallet) throw new StockError('NOT_FOUND', `المحفظة ${r.wallet_id} مو عندنا`);
    if (!wallet.isActive) throw new StockError('NOT_ALLOWED', `المحفظة «${wallet.name}» موقوفة`);
    if (wallet.currencyCode !== cur || r.currency.trim().toUpperCase() !== cur) throw new StockError('BAD_INPUT', `إيصال بعملة غير عملة الكشف (${cur}) — ما بنخمّن التحويل`);
    const day = await assertRealDay(tx, r.occurred_on.slice(0, 10) > today ? today : r.occurred_on.slice(0, 10));
    const dims = { storeId: posting.storeId, ...(country ? { countryId: country } : {}) };
    const lines: LineInput[] = [
      { account: 'WALLET', amount: r.amount, currencyCode: cur, walletId: wallet.id, ...dims },
      { account: 'RECEIVABLE_COURIER', amount: fixed(D(r.amount).negated(), 3), currencyCode: cur, ...(posting.receivableId ? { receivableId: posting.receivableId } : {}), ...dims },
    ];
    const posted = await post(tx, { key: `statement-receipt:${r.receipt_id}`, occurredOn: day, docType: 'STATEMENT', docId: posting.id, memo: `إيصال كشف ${posting.courierName} — ${d.statement_id}`, createdById: null, lines });
    await tx.statementReceipt.create({ data: { postingId: posting.id, omsReceiptId: r.receipt_id, walletId: wallet.id, amount: r.amount, currencyCode: cur, occurredOn: new Date(`${day}T00:00:00Z`), entryId: posted.entry.id } });
    received = received.plus(D(r.amount));
    firstWallet ??= wallet.id;
    lastEntry = posted.entry.id;
  }
  // what the owner already took off this statement for an amount owed back to the courier («اخصمه من كشف جاي»): it was never going to arrive.
  // When more arrived than the statement less the offset, the courier did not take it off: that part is still owed back, and opens again as a negative
  // receivable on this statement (its lines are already there), never as other income.
  const off = await offsetTotals(tx, posting);
  const expected = D(posting.total).minus(off.amount);
  const untaken = received.greaterThan(expected) ? (received.minus(expected).lessThan(off.amount) ? received.minus(expected) : off.amount) : ZERO;
  const gap = D(posting.total).minus(received).minus(off.amount.minus(untaken));
  if (untaken.greaterThan(ZERO)) {
    const docId = `${posting.id}:offset-untaken`;
    if (!(await tx.receivable.findFirst({ where: { docType: 'STATEMENT_CORRECTION', docId } }))) {
      const base = off.amount.isZero() ? ZERO : round6(off.base.times(untaken).dividedBy(off.amount));
      await tx.receivable.create({
        data: {
          number: await nextNumber(tx, 'receivable_number_seq', await getSetting(tx, 'receivables.numberPrefix')), kind: 'COURIER_STATEMENT', debtorKind: 'COURIER', debtorRef: posting.courierName,
          storeId: posting.storeId, currencyCode: cur, amount: fixed(untaken.negated(), 3), amountBase: fixed(base.negated(), 6), docType: 'STATEMENT_CORRECTION', docId, openedOn: new Date(`${today}T00:00:00Z`),
        },
      });
    }
  }
  if (!gap.isZero()) {
    const dims = { storeId: posting.storeId, ...(country ? { countryId: country } : {}) };
    const recv = posting.receivableId ? { receivableId: posting.receivableId } : {};
    const lines: LineInput[] = [];
    if (gap.greaterThan(ZERO)) {
      const name = await getSetting(tx, 'statement.gapExpenseType');
      const type = await tx.expenseType.findUnique({ where: { name } });
      if (!type) throw new StockError('NOT_FOUND', `نوع المصروف «${name}» مو موجود — أضفه من أنواع المصاريف`);
      lines.push({ account: 'EXPENSE', amount: fixed(gap, 3), currencyCode: cur, expenseTypeId: type.id, ...dims }, { account: 'RECEIVABLE_COURIER', amount: fixed(gap.negated(), 3), currencyCode: cur, ...recv, ...dims });
    } else {
      lines.push({ account: 'RECEIVABLE_COURIER', amount: fixed(gap.negated(), 3), currencyCode: cur, ...recv, ...dims }, { account: 'INCOME_OTHER', amount: fixed(gap, 3), currencyCode: cur, ...dims });
    }
    const code = d.gap_explanation_code?.trim();
    const posted = await post(tx, { key: `statement-gap:${posting.id}`, occurredOn: today, docType: 'STATEMENT', docId: posting.id, memo: `فرق كشف ${posting.courierName}${code ? ` — ${code}` : ''}`, createdById: null, lines });
    lastEntry = posted.entry.id;
  }
  await clearAtBookedRate(tx, { postingId: posting.id, receivableId: posting.receivableId, storeId: posting.storeId, countryId: country ?? null, currencyCode: cur, day: today, memo: `كشف ${posting.courierName} — ${d.statement_id}`, userId: null });
  await tx.statementPosting.update({
    where: { id: posting.id },
    data: { state: 'APPROVED', receivedTotal: fixed(received, 3), gap: fixed(gap, 3), gapCode: d.gap_explanation_code?.trim() || null, approvedOn: new Date(`${today}T00:00:00Z`) },
  });
  if (posting.receivableId) {
    await tx.receivable.update({
      where: { id: posting.receivableId },
      data: { status: 'SETTLED', settledOn: new Date(`${today}T00:00:00Z`), settledWalletId: firstWallet, settledAmount: fixed(received, 3), settleEntryId: lastEntry },
    });
  }
}

/** The approval's own payload carries the statement's orders when the matched event never came: the total is theirs. */
function withTotal(m: Matched): Matched {
  const sum = m.orders.reduce((a, o) => a.plus(D(o.collected).minus(D(o.courier_fee))), ZERO);
  return { ...m, total: fixed(sum, 3) };
}
