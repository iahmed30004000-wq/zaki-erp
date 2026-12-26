/**
 * A wallet may go below zero (decision 5 of 26/12: an expense can be written before the transfer that pays it arrives); it stays allowed and is shown
 * with a red warning. No import here, so a screen on the phone can use it without pulling the server code.
 */

/** True when a balance written as a decimal string («-12.500») is below zero; «-0.000» is not. */
export function isBelowZero(balance: string | null | undefined): boolean {
  const b = (balance ?? '').trim();
  return b.startsWith('-') && /[1-9]/.test(b);
}

export const BELOW_ZERO_CHIP = 'تحت الصفر';
export const BELOW_ZERO_NOTE = 'المحفظة تحت الصفر. هاد مسموح (ممكن مصروف انكتب قبل ما يوصل التحويل)، بس راجعها وحوّل لها.';
