import { describe, expect, it } from 'vitest';
import { D, Decimal, MoneyError, fixed, sum } from '@/core/money/decimal';
import { round3, round6, roundTo } from '@/core/money/round';
import { split } from '@/core/money/split';

const show = (xs: ReturnType<typeof split>, places = 3) => xs.map((x) => fixed(x, places));

describe('decimal: money is parsed from text and never from a float', () => {
  it('reads plain decimal text and refuses everything else', () => {
    expect(D('141.5').toString()).toBe('141.5');
    expect(D(' -0.001 ').toString()).toBe('-0.001');
    for (const bad of ['', 'abc', '1e3', '1,5', '١٢٣', '.5', '5.', 'NaN', 'Infinity']) {
      expect(() => D(bad), bad).toThrow(MoneyError);
    }
    // a JS number is not accepted at runtime either (JSON may already have rounded it)
    expect(() => D(1.41 as unknown as string)).toThrow(MoneyError);
  });

  it('keeps 60 digits: amount(18,3) × rate(24,12) is exact', () => {
    const a = D('123456789012345.678');
    const r = D('1.234567890123');
    expect(a.times(r).toString()).toBe('152415787532331.972687597938394');
    // the default Prisma.Decimal precision (20) would have cut this
    expect(new Decimal(a).times(r).toString().replace('.', '').length).toBeGreaterThan(20);
  });

  it('prints a fixed number of places, never an exponent, never -0', () => {
    expect(fixed(D('141'), 6)).toBe('141.000000');
    expect(fixed(D('0.0000001'), 3)).toBe('0.000');
    expect(fixed(D('-0.0004'), 3)).toBe('0.000');
    expect(fixed(D('-12.3456'), 3)).toBe('-12.346');
    expect(D('0.0000000001').toString()).toBe('0.0000000001');
  });
});

describe('rounding: half away from zero', () => {
  it('2.5 → 3 and −2.5 → −3; 1.0005 → 1.001 at three places', () => {
    expect(roundTo(D('2.5'), 0).toString()).toBe('3');
    expect(roundTo(D('-2.5'), 0).toString()).toBe('-3');
    expect(round3(D('1.0005')).toString()).toBe('1.001');
    expect(round3(D('-1.0005')).toString()).toBe('-1.001');
    expect(round6(D('100').times(D('1.41'))).toString()).toBe('141');
  });
});

describe('split: parts always add up to the total', () => {
  it('split(10.000, [2,1]) = [6.667, 3.333]', () => {
    expect(show(split('10.000', ['2', '1']))).toEqual(['6.667', '3.333']);
  });

  it('the leftover goes to the largest weight; a tie goes to the first', () => {
    // 1.000 over three equal weights: 0.333 ×3 = 0.999, the missing 0.001 lands on the FIRST
    expect(show(split('1.000', ['1', '1', '1']))).toEqual(['0.334', '0.333', '0.333']);
    // the largest weight is the second
    expect(show(split('1.000', ['1', '2', '1']))).toEqual(['0.250', '0.500', '0.250']);
    expect(show(split('0.010', ['1', '1', '1', '5']))).toEqual(['0.001', '0.001', '0.001', '0.007']);
  });

  it('works at other places and with a negative total, a zero weight, and a single part', () => {
    expect(show(split('-10', ['2', '1']), 3)).toEqual(['-6.667', '-3.333']);
    expect(show(split('5', ['0', '3']))).toEqual(['0.000', '5.000']);
    expect(show(split('7.77', ['1']))).toEqual(['7.770']);
    expect(show(split('100', ['1', '1', '1'], 0), 0)).toEqual(['34', '33', '33']);
  });

  it('refuses nothing to split over, a negative weight, and all-zero weights', () => {
    expect(() => split('1', [])).toThrow(MoneyError);
    expect(() => split('1', ['1', '-1'])).toThrow(MoneyError);
    expect(() => split('1', ['0', '0'])).toThrow(MoneyError);
  });

  it('property: 2000 random splits always sum to the total, to the last place', () => {
    let seed = 20261210;
    const rnd = () => {
      seed = (seed + 0x6d2b79f5) | 0;
      let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
    const pick = (n: number) => Math.floor(rnd() * n);
    for (let i = 0; i < 2000; i++) {
      const places = pick(4);
      const total = `${pick(2) ? '-' : ''}${pick(10 ** 9)}.${String(pick(1000)).padStart(3, '0')}`;
      const n = 1 + pick(8);
      const weights = Array.from({ length: n }, () => `${pick(500)}.${pick(100)}`);
      if (weights.every((w) => D(w).isZero())) weights[0] = '1';
      const parts = split(total, weights, places);
      expect(parts.length).toBe(n);
      expect(sum(parts).toString(), `${total} over ${weights.join(',')} at ${places}`).toBe(roundTo(D(total), places).toString());
      for (const p of parts) expect(p.decimalPlaces()).toBeLessThanOrEqual(places);
    }
  });
});
