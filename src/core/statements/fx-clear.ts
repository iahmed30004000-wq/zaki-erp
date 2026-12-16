/**
 * Closing a courier statement at the rate it was BOOKED at (switch `statements.clearAtBookedRate`, off by default).
 *
 * The statement is booked as a receivable at the rate of its matching day; each receipt (and the gap) clears it at the rate of ITS day. When the rate moved between the two, the
 * receivable keeps a small base figure although nothing is owed any more (the currency balance is zero, the base balance is not). OFF = today's rule: the residue stays on the receivable.
 * ON = after the approval's own entries, one more entry sweeps that residue to «فرق صرف», explicitly, and the receivable ends at zero in both:
 *
 *     RECEIVABLE_COURIER (base) ← FX_DIFF (base)     (the residue, with its sign: a loss when we received less in base than we booked, a gain when more)
 *
 * It runs only when the receivable's own lines are all rated and its currency balance is zero (a statement fully cleared by receipts and gap); anything else is left as it is.
 * Nothing is deleted or edited: an extra entry, keyed by the posting, so a replay writes it once. It runs once, at the approval: a later correction (or «سدّ المستحق السالب») that clears at another day's rate is not swept.
 */
import type { Prisma } from '@prisma/client';
import { valueLine } from '../assembly/common';
import { type LineInput, post } from '../ledger/post';
import { D, ZERO } from '../money/decimal';
import { baseCurrency } from '../rates/rates';
import { getSetting } from '../settings/settings';

export async function clearAtBookedRate(
  tx: Prisma.TransactionClient,
  p: { postingId: string; receivableId: string | null; storeId: string; countryId: string | null; currencyCode: string; day: string; memo: string; userId: string | null }
): Promise<{ residue: string } | null> {
  if (!p.receivableId || !(await getSetting(tx, 'statements.clearAtBookedRate'))) return null;
  const lines = await tx.journalLine.findMany({ where: { receivableId: p.receivableId, account: 'RECEIVABLE_COURIER' }, select: { amount: true, amountBase: true, currencyCode: true } });
  if (lines.length === 0 || lines.some((l) => l.amountBase === null)) return null;
  const inCurrency = lines.filter((l) => l.currencyCode === p.currencyCode).reduce((a, l) => a.plus(D(l.amount)), ZERO);
  if (!inCurrency.isZero()) return null;
  const residue = lines.reduce((a, l) => a.plus(D(l.amountBase!)), ZERO);
  if (residue.isZero()) return null;
  const v = valueLine(residue); // positive residue: the receivable still holds base we will never receive → credit it, debit the exchange difference
  const neg = valueLine(residue.negated());
  const dims = { storeId: p.storeId, ...(p.countryId ? { countryId: p.countryId } : {}), receivableId: p.receivableId };
  const base = await baseCurrency(tx);
  const entry: LineInput[] = [
    { account: 'RECEIVABLE_COURIER', amount: neg.amount, baseAmount: neg.baseAmount, currencyCode: base, ...dims },
    { account: 'FX_DIFF', amount: v.amount, baseAmount: v.baseAmount, currencyCode: base, receivableId: p.receivableId, storeId: p.storeId, ...(p.countryId ? { countryId: p.countryId } : {}) },
  ];
  await post(tx, { key: `statement-fx-clear:${p.postingId}`, occurredOn: p.day, docType: 'STATEMENT', docId: p.postingId, memo: `${p.memo} — فرق صرف عند الإقفال`, createdById: p.userId, lines: entry });
  return { residue: residue.toString() };
}
