import { describe, expect, it } from 'vitest';
import { curve } from '@/components/ui/curve';
import { RANGES, axisOf, changeOf, compact, rangeKey, rangeOf, sparkOf } from '@/core/home/dashboard';
import { NAV_GROUPS, NAV_ITEMS } from '@/core/layout/registry';
import { waitingBadges } from '@/core/layout/more';
import { D } from '@/core/money/decimal';

const DAY = 86_400_000;
const next = (day: string) => new Date(new Date(`${day}T00:00:00Z`).getTime() + DAY).toISOString().slice(0, 10);

describe('the ranges of the home', () => {
  it('an unknown range in the address is the 30 days', () => {
    expect(rangeKey('7d')).toBe('7d');
    expect(rangeKey('x')).toBe('30d');
    expect(rangeKey(undefined)).toBe('30d');
  });

  it.each(RANGES.map((r) => r.key))('%s: the pieces follow each other with no gap and no overlap, and end today', (key) => {
    for (const today of ['2027-01-01', '2028-02-29', '2026-07-31']) {
      const r = rangeOf(key, today);
      for (const side of ['now', 'before'] as const) {
        expect(r.buckets[0][side].from).toBe(r[side].from);
        expect(r.buckets[r.buckets.length - 1][side].to).toBe(r[side].to);
        if (key === '12m' && side === 'before') continue; // it stops on the same day of the month we are in
        for (let i = 1; i < r.buckets.length; i++) expect(r.buckets[i][side].from).toBe(next(r.buckets[i - 1][side].to));
      }
      expect(r.now.to).toBe(today);
      expect(r.before.to < r.now.from).toBe(true);
    }
  });

  it('the days before are the same number of days, right before', () => {
    expect(rangeOf('7d', '2027-01-01')).toMatchObject({ now: { from: '2026-12-26', to: '2027-01-01' }, before: { from: '2026-12-19', to: '2026-12-25' } });
    expect(rangeOf('30d', '2027-01-01').buckets).toHaveLength(30);
    expect(rangeOf('90d', '2027-01-01').buckets).toHaveLength(13);
  });

  it('a year is twelve calendar months; the month we are in is compared with the same days a year ago', () => {
    const r = rangeOf('12m', '2028-02-29');
    expect(r.buckets).toHaveLength(12);
    expect(r.buckets[0].now).toEqual({ from: '2027-03-01', to: '2027-03-31' });
    expect(r.buckets[11]).toMatchObject({ now: { from: '2028-02-01', to: '2028-02-29' }, before: { from: '2027-02-01', to: '2027-02-28' } });
  });
});

describe('the change beside a figure', () => {
  it('says how much, which way, and whether it is good', () => {
    expect(changeOf('110.000', '100.000')).toEqual({ text: '+10.0%', up: true, good: true });
    expect(changeOf('90.000', '100.000')).toEqual({ text: '−10.0%', up: false, good: false });
  });
  it('for the expenses a fall is the good news', () => {
    expect(changeOf('90.000', '100.000', true)?.good).toBe(true);
    expect(changeOf('110.000', '100.000', true)?.good).toBe(false);
  });
  it('out of a loss is up, not down', () => {
    expect(changeOf('50.000', '-100.000')).toMatchObject({ text: '+150.0%', up: true, good: true });
  });
  it('nothing before: nothing to compare; no move: 0%', () => {
    expect(changeOf('50.000', '0.000')).toBeNull();
    expect(changeOf('100.000', '100.000', true)).toEqual({ text: '0%', up: true, good: true });
  });
});

describe('the drawing', () => {
  it('the side goes in round steps over the biggest value, from zero', () => {
    const a = axisOf(['0.000', '870.000', '312.500']);
    expect(a.ticks.map((t) => t.text)).toEqual(['0', '250', '500', '750', '1 ألف']);
    expect([a.place('0.000'), a.place('500.000'), a.place('1000.000')]).toEqual([0, 500, 1000]);
  });
  it('a day under zero is drawn under the zero line, inside the drawing', () => {
    const a = axisOf(['-40.000', '100.000']);
    expect(a.ticks[0].text).toBe('-50');
    expect(a.place('-40.000')).toBeGreaterThan(0);
    expect(a.place('-40.000')).toBeLessThan(a.place('0.000'));
  });
  it('no sales at all: a flat empty drawing, never a division by zero', () => {
    const a = axisOf(['0.000', '0.000']);
    expect(a.place('0.000')).toBe(0);
    expect(a.ticks).toHaveLength(5);
  });
  it('big amounts are short words, in Arabic', () => {
    expect(['950', '12500', '3000000', '-2500'].map((v) => compact(D(v)))).toEqual(['950', '12.5 ألف', '3 مليون', '-2.5 ألف']);
  });
  it('the little line: between its own ends; nothing for one point or no change', () => {
    expect(sparkOf(['5', '10', '7.5'])).toEqual([0, 1000, 500]);
    expect(sparkOf(['5'])).toEqual([]);
    expect(sparkOf(['5', '5'])).toEqual([]);
  });
  it('the curve passes through every point and holds no broken number', () => {
    const d = curve([[0, 10], [10, 10], [20, 0], [30, 40]]);
    expect(d).not.toMatch(/NaN|Infinity/);
    for (const p of ['M 0 10', '10 10', '20 0', '30 40']) expect(d).toContain(p);
    expect(curve([])).toBe('');
  });
});

describe('the menu', () => {
  it('what waits is counted on the line it is decided on', () => {
    const b = waitingBadges([{ id: 'proposals', count: 3 }, { id: 'counts', count: 0 }, { id: 'damage', count: 1 }]);
    expect(b).toEqual({ inbox: 3, damage: 1 });
    for (const id of Object.keys(b)) expect(NAV_ITEMS.some((n) => n.id === id)).toBe(true);
  });
  it('the sections under «الإعدادات» are the last ones, in one piece', () => {
    const first = NAV_GROUPS.findIndex((g) => g.setup);
    expect(first).toBeGreaterThan(0);
    expect(NAV_GROUPS.slice(first).every((g) => g.setup)).toBe(true);
  });
});
