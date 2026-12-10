import { describe, expect, it } from 'vitest';
import { normName } from '@/core/items/auto-link';
import { QtyError, exactSix, parseQty, parseRatio } from '@/core/items/quantity';
import { fixed } from '@/core/money/decimal';

describe('a quantity as typed', () => {
  it('whole, decimal and fraction forms are read exactly', () => {
    expect(fixed(parseQty('12'), 6)).toBe('12.000000');
    expect(fixed(parseQty('0.5'), 6)).toBe('0.500000');
    expect(fixed(parseQty('1/50'), 6)).toBe('0.020000');
    expect(fixed(parseQty('3/4'), 6)).toBe('0.750000');
    expect(fixed(parseQty('١٢٫٥'), 6)).toBe('12.500000'); // Arabic digits are read, shown back as Western
  });
  it('a ratio keeps a fraction exact until the one division at the end', () => {
    const { num, den } = parseRatio('1/48');
    expect(fixed(num.times(24).dividedBy(den), 6)).toBe('0.500000'); // half a box, not 0.499999…
    const dec = parseRatio('12.5');
    expect(fixed(dec.num.dividedBy(dec.den), 6)).toBe('12.500000');
  });
  it('anything else is refused with a sentence', () => {
    for (const bad of ['', 'abc', '1,5', '1/0', '-2', '1/2/3', '1e3']) expect(() => parseQty(bad), bad).toThrow(QtyError);
  });
  it('a figure that needs more than six places is refused, never rounded', () => {
    expect(fixed(exactSix(parseQty('1/50')), 6)).toBe('0.020000');
    expect(() => exactSix(parseQty('1/3'))).toThrow('أكتر من 6 خانات');
    expect(() => exactSix(parseQty('0.0000001'))).toThrow(QtyError);
  });
});

describe('names compare without marks, hamza forms, case or punctuation', () => {
  it('the same article written two ways is one name', () => {
    expect(normName('كِريم  الأيدي!')).toBe(normName('كريم الايدي'));
    expect(normName('Hand-Cream')).toBe(normName('hand cream'));
    expect(normName('مياه')).not.toBe(normName('ميّاه ثانية'));
  });
});
