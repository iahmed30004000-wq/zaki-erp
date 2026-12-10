/**
 * Display of an amount held as a decimal STRING (all API bodies carry money as strings — S01 adds `decimal.ts` beside this).
 * No floating point anywhere: the digits are grouped by string. Western digits, always.
 */
export function groupDigits(intPart: string): string {
  return intPart.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

/** "-1234.5" with 2 places → "-1,234.50". Truncates extra places; pads missing ones; never rounds through a float. */
export function formatDecimalString(value: string, places = 2): string {
  const m = /^(-?)(\d+)(?:\.(\d+))?$/.exec(value.trim());
  if (!m) return value;
  const [, sign, int, frac = ''] = m;
  const f = places > 0 ? '.' + (frac + '0'.repeat(places)).slice(0, places) : '';
  return `${sign}${groupDigits(int)}${f}`;
}
