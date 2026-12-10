/**
 * The ONE door numbers go through. Money and quantities are `Prisma.Decimal` here, parsed from STRINGS (every API body carries money as a
 * string — a JSON number is already a float and is refused), computed with 60 digits so `amount(18,3) × rate(24,12)` is never cut short,
 * and rounded half away from zero (02 §5.2). No `parseFloat`, `Number(` or `.toFixed(` anywhere under src/core (a guard test says so).
 */
import { Prisma } from '@prisma/client';

export const Decimal = Prisma.Decimal.clone({
  precision: 60,
  rounding: Prisma.Decimal.ROUND_HALF_UP,
  // never an exponent in a printed number: «1e-7» in a ledger is a bug waiting to happen
  toExpNeg: -1000,
  toExpPos: 1000,
});
export type Dec = InstanceType<typeof Decimal>;

export class MoneyError extends Error {
  constructor(
    public readonly code: 'BAD_DECIMAL' | 'BAD_SPLIT',
    message: string
  ) {
    super(message);
    this.name = 'MoneyError';
  }
}

const PLAIN = /^[+-]?\d+(\.\d+)?$/;

/** Read a decimal from a string (or a value that already is a Decimal). A JS number is refused: it may already have lost digits. */
export function D(value: string | Prisma.Decimal | Dec): Dec {
  if (typeof value === 'string') {
    const t = value.trim();
    if (!PLAIN.test(t)) throw new MoneyError('BAD_DECIMAL', `«${value}» مو رقم صحيح`);
    return new Decimal(t);
  }
  const other: unknown = value;
  if (other instanceof Decimal) return other;
  if (Prisma.Decimal.isDecimal(other)) return new Decimal(String(other));
  throw new MoneyError('BAD_DECIMAL', 'المبلغ لازم يجي نص مو رقم عشري');
}

export const ZERO: Dec = new Decimal(0);

/** A fixed number of places as text («141.000000»): never an exponent, never «-0». */
export function fixed(value: Dec, places: number): string {
  const r = value.toDecimalPlaces(places);
  const neg = r.isNegative() && !r.isZero();
  const [int, frac = ''] = r.abs().toString().split('.');
  const body = places > 0 ? `${int}.${(frac + '0'.repeat(places)).slice(0, places)}` : int;
  return neg ? `-${body}` : body;
}

/** Number of decimal places the text really uses (trailing zeros do not count). */
export function placesOf(value: Dec): number {
  return Math.max(0, value.decimalPlaces());
}

export const sum = (values: readonly Dec[]): Dec => values.reduce((a, b) => a.plus(b), ZERO);
