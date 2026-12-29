import { describe, expect, it } from 'vitest';
import { foldArabic, jumpMatches } from '@/core/layout/more';
import { NAV_GROUPS, NAV_ITEMS } from '@/core/layout/registry';

const ids = (q: string, max?: number) => jumpMatches(NAV_ITEMS, q, NAV_GROUPS, max).map((i) => i.id);

describe('«روح لشاشة…» in the desktop bar', () => {
  it('finds a screen by its name', () => {
    expect(ids('الأصناف')[0]).toBe('items');
    expect(ids('المحافظ')[0]).toBe('wallets');
  });

  it('Arabic typed loosely still finds it: no hamza, ه for ة, ى for ي, vowels and tatweel', () => {
    expect(foldArabic('الأصـنافُ')).toBe(foldArabic('الاصناف'));
    expect(ids('الاصناف')[0]).toBe('items');
    expect(foldArabic('مطابقة')).toBe('مطابقه');
    expect(foldArabic('مدى')).toBe('مدي');
  });

  it('every word must be there; a word of the group counts too, but the name wins', () => {
    expect(ids('النقل مخازن')[0]).toBe('stock-transfers');
    const byGroup = ids('الربط', 20);
    expect(byGroup).toContain('link-tokens');
  });

  it('nothing typed finds nothing, and the list is short', () => {
    expect(ids('')).toEqual([]);
    expect(ids('   ')).toEqual([]);
    expect(ids('ال').length).toBeLessThanOrEqual(6);
    expect(ids('كلمة ما إلها شاشة')).toEqual([]);
  });

  it('only the screens it is given (the person’s own) can be found', () => {
    const mine = NAV_ITEMS.filter((i) => i.id !== 'wallets');
    expect(jumpMatches(mine, 'المحافظ', NAV_GROUPS).map((i) => i.id)).not.toContain('wallets');
  });
});
