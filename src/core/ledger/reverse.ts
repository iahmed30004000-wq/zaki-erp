/**
 * A correction is a mirror entry that points at the original — never an edit, never a delete (02 §5.1). Every line keeps the ORIGINAL rate and
 * base amount with the sign flipped, so the pair nets to exactly zero whatever the rate did since. Reversing twice returns the first reversal.
 */
import type { Prisma } from '@prisma/client';
import { fixed, D } from '../money/decimal';

import { LedgerError } from './errors';
import { type PostResult } from './post';

export async function reverse(
  tx: Prisma.TransactionClient,
  entryId: string,
  reason: string,
  opts: { userId?: string | null; occurredOn?: string } = {}
): Promise<PostResult> {
  if (!reason.trim()) throw new LedgerError('BAD_ENTRY', 'اكتب سبب العكس');
  const key = `reverse:${entryId}`;
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${key}))`;

  const original = await tx.journalEntry.findUnique({ where: { id: entryId }, include: { lines: { orderBy: { pos: 'asc' } } } });
  if (!original) throw new LedgerError('NOT_FOUND', 'القيد غير موجود');
  if (original.reversalOfId) throw new LedgerError('CANNOT_REVERSE_A_REVERSAL', 'هذا قيد عكس: ما بينعكس، سجّل قيد جديد بدله');

  const include = { lines: { orderBy: { pos: 'asc' as const } } };
  const existing = await tx.journalEntry.findUnique({ where: { reversalOfId: entryId }, include });
  if (existing) return { entry: existing, replayed: true };

  const entry = await tx.journalEntry.create({
    data: {
      occurredOn: opts.occurredOn ? new Date(`${opts.occurredOn}T00:00:00Z`) : original.occurredOn,
      docType: 'REVERSAL',
      docId: original.id,
      number: original.number ? `${original.number}-R` : undefined,
      memo: reason.trim(),
      key,
      reversalOfId: original.id,
      createdById: opts.userId ?? null,
      lines: {
        create: original.lines.map((l) => ({
          pos: l.pos,
          account: l.account,
          amount: fixed(D(l.amount).negated(), 3),
          currencyCode: l.currencyCode,
          // an unrated line is reversed unrated (it is rated later with its twin); a rated one at its own frozen rate
          rate: l.rate === null ? null : D(l.rate).toString(),
          amountBase: l.amountBase === null ? null : fixed(D(l.amountBase).negated(), 6),
          walletId: l.walletId,
          warehouseId: l.warehouseId,
          itemId: l.itemId,
          batchId: l.batchId,
          expenseTypeId: l.expenseTypeId,
          partnerId: l.partnerId,
          receivableId: l.receivableId,
          countryId: l.countryId,
          storeId: l.storeId,
          campaignRef: l.campaignRef,
          orderRef: l.orderRef,
          assemblyOrderId: l.assemblyOrderId,
          transferId: l.transferId,
          isCommission: l.isCommission,
        })),
      },
    },
    include,
  });
  return { entry, replayed: false };
}

