/**
 * «اخصمه من كشف جاي» (decision 9 of 26/12): what was taken off a statement for an amount owed back to its courier. The offset entry's docType is
 * `OFFSET_DOC` and its docId the statement it was taken off; its credit line sits on that statement's receivable. Read by the approval.
 */
import type { Prisma, PrismaClient } from '@prisma/client';
import { D, ZERO } from '../money/decimal';

type Client = PrismaClient | Prisma.TransactionClient;

export const OFFSET_DOC = 'RECEIVABLE_OFFSET';

/** What was already taken off a statement, in its own currency and in base, and how many of its lines have no base yet. */
export async function offsetTotals(client: Client, posting: { id: string; receivableId: string | null }) {
  if (!posting.receivableId) return { amount: ZERO, base: ZERO, unrated: 0 };
  const s = await client.journalLine.aggregate({ where: { account: 'RECEIVABLE_COURIER', receivableId: posting.receivableId, amount: { lt: 0 }, entry: { docType: OFFSET_DOC, docId: posting.id } }, _sum: { amount: true, amountBase: true }, _count: { _all: true, amountBase: true } });
  // an offset is refused on a day with no rate, so every line has its base; `unrated` says so if one ever does not (its base is then not in `base`)
  return { amount: D(s._sum.amount ?? '0').negated(), base: D(s._sum.amountBase ?? '0').negated(), unrated: s._count._all - s._count.amountBase };
}

export async function offsetOf(client: Client, posting: { id: string; receivableId: string | null }) {
  return (await offsetTotals(client, posting)).amount;
}

/** Locks a statement for the rest of the transaction (an approval, a correction and an offset of the same statement wait for each other) and reads it again. */
export async function lockPosting(tx: Prisma.TransactionClient, id: string) {
  await tx.$executeRaw`SELECT id FROM statement_posting WHERE id = ${id} FOR UPDATE`;
  return tx.statementPosting.findUniqueOrThrow({ where: { id } });
}
