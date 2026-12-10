import { describe, expect, it } from 'vitest';
import { periodOf } from '@/core/profit/periods';

describe('the profit period picker', () => {
  it('this month runs from the first to today; last month is whole, also across the new year and in February', () => {
    expect(periodOf('month', '2026-12-10').period).toEqual({ from: '2026-12-01', to: '2026-12-10' });
    expect(periodOf('last', '2026-12-10').period).toEqual({ from: '2026-11-01', to: '2026-11-30' });
    expect(periodOf('last', '2027-01-05').period).toEqual({ from: '2026-12-01', to: '2026-12-31' });
    expect(periodOf('last', '2028-03-02').period).toEqual({ from: '2028-02-01', to: '2028-02-29' });
  });
  it('the year, the whole life, and two typed days (a bad pair falls back to this month)', () => {
    expect(periodOf('year', '2026-12-10').period).toEqual({ from: '2026-01-01', to: '2026-12-10' });
    expect(periodOf('all', '2026-12-10').period.from).toBe('1970-01-01');
    expect(periodOf('custom', '2026-12-10', '2026-02-01', '2026-02-15')).toEqual({ key: 'custom', period: { from: '2026-02-01', to: '2026-02-15' } });
    expect(periodOf('custom', '2026-12-10', '2026-02-20', '2026-02-15').key).toBe('month');
    expect(periodOf('custom', '2026-12-10', 'x', 'y').key).toBe('month');
    expect(periodOf(undefined, '2026-12-10').key).toBe('month');
  });
});
