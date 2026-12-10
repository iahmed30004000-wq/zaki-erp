/**
 * Splitting one amount over weights so the parts ADD UP TO THE WHOLE, always.
 *
 * Started from Workspace `src/lib/manufacturing/costing.ts` (zaki-workspace @ b2b4854): exact fractions first, ONE rounding, and parts that
 * add up to the total. The leftover rule is the ERP plan's (02 §5.2 / S01), not the Workspace one: whatever rounding leaves over goes to the
 * part with the LARGEST weight (a tie: the first). Weights are never changed by this function.
 */
import { type Dec, D, MoneyError, sum } from './decimal';
import { roundTo } from './round';

export function split(total: string | Dec, weights: ReadonlyArray<string | Dec>, places = 3): Dec[] {
  if (weights.length === 0) throw new MoneyError('BAD_SPLIT', 'ما في أجزاء للتقسيم');
  const w = weights.map((x) => D(x));
  if (w.some((x) => x.isNegative())) throw new MoneyError('BAD_SPLIT', 'الوزن ما بصير سالب');
  const all = sum(w);
  if (all.isZero()) throw new MoneyError('BAD_SPLIT', 'مجموع الأوزان صفر');

  const whole = roundTo(D(total), places);
  const parts = w.map((x) => roundTo(whole.times(x).dividedBy(all), places));
  const leftover = whole.minus(sum(parts));
  if (!leftover.isZero()) {
    let at = 0;
    w.forEach((x, i) => {
      if (x.greaterThan(w[at])) at = i;
    });
    parts[at] = parts[at].plus(leftover);
  }
  return parts;
}
