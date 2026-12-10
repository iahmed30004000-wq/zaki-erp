import { type Dec, Decimal } from './decimal';

/** Rounding is half away from zero to the minor unit (02 §5.2): 2.5 → 3, −2.5 → −3. */
export const MODE = Decimal.ROUND_HALF_UP;

export const roundTo = (value: Dec, places: number): Dec => value.toDecimalPlaces(places, MODE);
/** Base-currency amounts and unit costs: six places. */
export const round6 = (value: Dec): Dec => roundTo(value, 6);
/** Money in its own currency and quantities: three places (the column type). */
export const round3 = (value: Dec): Dec => roundTo(value, 3);
/** To the minor unit of a currency whose minor unit has `minor` places (a setting of the currency, never a constant). */
export const roundMinor = (value: Dec, minor: number): Dec => roundTo(value, minor);
