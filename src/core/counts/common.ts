/**
 * Counts «جرد» (02 §4.8): the words, the sheet's rules and the two helpers the steps share. Ported in spirit from the OMS counts (blind, the counter never approves,
 * the expected figure frozen) and the Workspace count (`startCount`/`decideCount`).
 */
import type { Prisma } from '@prisma/client';
import { type Dec, D, ZERO, fixed } from '../money/decimal';
import { round6 } from '../money/round';
import { StockError } from '../stock/errors';

export const STATUS_LABEL: Record<string, string> = { OPEN: 'مفتوحة', SUBMITTED: 'مقدَّمة', APPROVED: 'معتمدة', VOIDED: 'ملغاة' };
export const MODE_LABEL: Record<string, string> = { REGULAR: 'جرد عادي', OPENING: 'جرد افتتاحي' };

export const need = (cond: unknown, message: string, code: 'BAD_INPUT' | 'NOT_ALLOWED' | 'NOT_FOUND' = 'BAD_INPUT'): void => {
  if (!cond) throw new StockError(code, message);
};

export async function nextSheetNumber(tx: Prisma.TransactionClient, prefix: string): Promise<string> {
  const rows = await tx.$queryRawUnsafe<{ n: bigint }[]>("SELECT nextval('count_number_seq') AS n");
  return `${prefix}${String(rows[0]!.n).padStart(6, '0')}`;
}

/** The unit cost of an item's most recent priced batch, anywhere: what a surplus is entered at. Null when the item never had a price. */
export async function lastUnitCost(client: Prisma.TransactionClient, itemId: string): Promise<Dec | null> {
  const batches = await client.batch.findMany({ where: { itemId, costPending: false, qtyIn: { gt: 0 } }, orderBy: [{ receivedAt: 'desc' }, { number: 'desc' }], take: 12 });
  for (const b of batches) {
    if (D(b.qtyOnHand).greaterThan(ZERO) && D(b.valueBase).greaterThan(ZERO)) return round6(D(b.valueBase).dividedBy(D(b.qtyOnHand)));
    const moves = await client.stockMove.findMany({ where: { batchId: b.id, valueBase: { gt: 0 } }, select: { valueBase: true } });
    const total = moves.reduce((a, m) => a.plus(D(m.valueBase)), ZERO);
    if (total.greaterThan(ZERO)) return round6(total.dividedBy(D(b.qtyIn)));
  }
  return null;
}

export const q3 = (v: string | Dec): string => fixed(D(v), 3);
