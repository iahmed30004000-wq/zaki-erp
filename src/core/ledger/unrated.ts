/**
 * «Unrated» ledger lines (Fix 1a, 14/12). A line written with no exchange rate for its day has `rate` and `amountBase` both NULL until a rate is typed
 * (it is rated ONCE, never edited). A reader that needs the base figure goes through `baseOf` / `rateOf`: they answer the figure, or refuse in plain words —
 * never zero, never a guess. Screens that can show «— بده سعر صرف» instead (Fix 1d) test `isRated` first.
 */
import type { Prisma } from '@prisma/client';
import { type Dec, D } from '../money/decimal';
import { LedgerError } from './errors';

export interface MaybeRated {
  rate?: Prisma.Decimal | string | null;
  amountBase: Prisma.Decimal | string | null;
  currencyCode?: string;
}

export const isRated = (l: MaybeRated): boolean => l.amountBase !== null && l.rate !== null;

export const UNRATED_SENTENCE = 'في حركة بعملة بلدها لسا ما إلها سعر صرف — اكتب السعر من «أسعار الصرف» وبعدها بتنحسب';

export function baseOf(l: MaybeRated): Dec {
  if (l.amountBase === null) throw new LedgerError('UNRATED', UNRATED_SENTENCE, l.currencyCode ? { currency: l.currencyCode } : undefined);
  return D(l.amountBase);
}

export function rateOf(l: MaybeRated): Dec {
  if (l.rate === null || l.rate === undefined) throw new LedgerError('UNRATED', UNRATED_SENTENCE, l.currencyCode ? { currency: l.currencyCode } : undefined);
  return D(l.rate);
}
