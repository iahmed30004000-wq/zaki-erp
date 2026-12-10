/**
 * Damage «إتلاف» (02 §4.7): the words, the outcomes, and the two small helpers every step uses.
 */
import type { Prisma } from '@prisma/client';
import { type Dec, D, ZERO, fixed } from '../money/decimal';
import { round6 } from '../money/round';
import { StockError } from '../stock/errors';

import { OUTCOMES } from './words';

export { DEBTOR_LABEL, EFFECT_TEXT, OUTCOMES, OUTCOME_LABEL, STATUS_LABEL, TARGET_LABEL } from './words';

export const isOutcome = (v: string): boolean => OUTCOMES.includes(v);

/** The next number of a document: the setting's prefix and six digits. */
export async function nextNumber(tx: Prisma.TransactionClient, seq: 'damage_number_seq' | 'receivable_number_seq' | 'assembly_number_seq' | 'count_number_seq', prefix: string): Promise<string> {
  const rows = await tx.$queryRawUnsafe<{ n: bigint }[]>(`SELECT nextval('${seq}') AS n`);
  return `${prefix}${String(rows[0]!.n).padStart(6, '0')}`;
}

/** What `missing` units of a lot are worth, by the same rule the receiving used: the whole value when none of it arrived, else rounded once. */
export function shareOf(valueBase: string | Dec, qty: string | Dec, part: string | Dec): Dec {
  const q = D(qty), p = D(part);
  if (p.lessThanOrEqualTo(ZERO) || q.lessThanOrEqualTo(ZERO)) return ZERO;
  return p.greaterThanOrEqualTo(q) ? D(valueBase) : round6(D(valueBase).times(p).dividedBy(q));
}

export const need = (cond: unknown, message: string, code: 'BAD_INPUT' | 'NOT_ALLOWED' = 'BAD_INPUT') => {
  if (!cond) throw new StockError(code, message);
};

export const q3 = (d: Dec) => fixed(d, 3);
