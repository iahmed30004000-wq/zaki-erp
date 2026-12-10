/** The widths of a bar chart, from the same rows as its table (no chart without its table): each bar is |value| ÷ the biggest |value|, in whole percent; a non-zero value is at least 2. */
import { D, ZERO } from '../money/decimal';

export function barWidths(values: string[]): number[] {
  const abs = values.map((v) => D(v).abs());
  const max = abs.reduce((a, b) => (b.greaterThan(a) ? b : a), ZERO);
  if (max.isZero()) return values.map(() => 0);
  return abs.map((a) => (a.isZero() ? 0 : Math.max(2, Number.parseInt(a.dividedBy(max).times(100).toDecimalPlaces(0).toString(), 10))));
}
