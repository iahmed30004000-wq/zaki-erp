import { describe, expect, it } from 'vitest';
import { addNotes, mergeNotes, needsRateSentence, noteOf } from '@/core/ledger/unrated';

describe('the «بدها سعر صرف» note (Fix 1d)', () => {
  it('nothing left out gives no note at all', () => {
    expect(noteOf([])).toBeNull();
    expect(noteOf([{ currencyCode: 'JOD', lines: 0 }])).toBeNull();
    expect(mergeNotes(null, undefined)).toBeNull();
    expect(addNotes(null)).toBeNull();
  });
  it('lines of one currency add up; currencies are sorted', () => {
    expect(noteOf([{ currencyCode: 'SYP', lines: 2 }, { currencyCode: 'JOD', lines: 1 }, { currencyCode: 'SYP', lines: 3 }])).toEqual({ lines: 6, currencies: ['JOD', 'SYP'] });
  });
  it('disjoint readers add; overlapping readers on one screen never count a line twice (the largest, «على الأقل»)', () => {
    const a = { lines: 3, currencies: ['JOD'] };
    const b = { lines: 3, currencies: ['JOD', 'SYP'] };
    expect(addNotes(a, b)).toEqual({ lines: 6, currencies: ['JOD', 'SYP'] });
    expect(mergeNotes(a, b)).toEqual({ lines: 3, currencies: ['JOD', 'SYP'], atLeast: true });
    expect(mergeNotes(a)).toEqual(a);
    expect(needsRateSentence(mergeNotes(a, b)!)).toContain('3 حركة على الأقل');
    expect(needsRateSentence(a)).not.toContain('على الأقل');
  });
});
