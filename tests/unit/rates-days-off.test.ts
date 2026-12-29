import { describe, expect, it } from 'vitest';
import { cleanWeekend, parseHolidays } from '@/core/rates/rates';

/** The owner's days off for «سعر قديم» (29/12): typed on the rates screen, checked before they are saved. */
describe('days off for the carried rate', () => {
  it('holidays: commas, Arabic commas and spaces separate them; each kept once, in order', () => {
    expect(parseHolidays('2027-01-01, 2026-12-25،2027-01-01  2027-04-10')).toEqual({ days: ['2026-12-25', '2027-01-01', '2027-04-10'], bad: null });
    expect(parseHolidays('')).toEqual({ days: [], bad: null });
  });

  it('holidays: a date that does not exist, or is not a date, is named, never saved silently', () => {
    expect(parseHolidays('2027-01-01, 2027-02-30').bad).toBe('2027-02-30');
    expect(parseHolidays('1/1/2027').bad).toBe('1/1/2027');
  });

  it('weekend: digits 0 to 6 only, each once, in order; none at all is allowed', () => {
    expect(cleanWeekend(['6', '5', '5', '9', 'x'])).toBe('5,6');
    expect(cleanWeekend([])).toBe('');
  });
});
