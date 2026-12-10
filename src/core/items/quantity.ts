/**
 * A quantity as a person types it: `12`, `0.5` or a fraction `1/50`. Exact arithmetic (Decimal), never a float, and a figure that cannot be
 * kept exactly in six places is refused with a sentence instead of being rounded (ported rule: Workspace `parseQtyMicro`, zaki-workspace @ b2b4854).
 */
import { type Dec, Decimal } from '../money/decimal';

export class QtyError extends Error {}

// Arabic-Indic digits (U+0660–U+0669) and the Arabic decimal mark (U+066B) are read, so a figure typed on an Arabic keyboard works; the screens only ever show Western digits.
const normalise = (t: string) =>
  t.replace(/[\u0660-\u0669]/g, (c) => String(c.charCodeAt(0) - 0x0660)).replace(/\s+/g, '').replace('\u066B', '.');

export const QTY_PLACES = 6;

/** The figure as a ratio of two whole numbers, so a pack conversion can be done in one division at the end (1/48 of a carton of 24 is exactly 1/2). */
export function parseRatio(text: string): { num: Dec; den: Dec } {
  const t = normalise(text);
  if (/^\d+(\.\d+)?$/.test(t)) {
    const places = (t.split('.')[1] ?? '').length;
    return { num: new Decimal(t.replace('.', '')), den: new Decimal(10).pow(places) };
  }
  const frac = /^(\d+)\/(\d+)$/.exec(t);
  if (frac) {
    const den = new Decimal(frac[2]!);
    if (den.isZero()) throw new QtyError('المقام ما بيكون صفر');
    return { num: new Decimal(frac[1]!), den };
  }
  throw new QtyError('اكتب الكمية أرقام بس، أو كسر مثل 1/50');
}

export function parseQty(text: string): Dec {
  const { num, den } = parseRatio(text);
  return num.dividedBy(den);
}

/** The value kept to six places; refuses a figure that would need more (a third is not exact). */
export function exactSix(d: Dec): Dec {
  if (d.decimalPlaces() > QTY_PLACES) throw new QtyError('الكمية ما بتنحفظ بدقة (أكتر من 6 خانات بعد الفاصلة)، اكتبها بأرقام أقل');
  return d;
}
