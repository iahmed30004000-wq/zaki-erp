import { describe, expect, it } from 'vitest';
import { formatDecimalString, groupDigits } from '@/core/money/format';
import { isTest, read, walk } from '../helpers/files';

describe('Western digits everywhere', () => {
  it('no Arabic-Indic digit in code or styles', () => {
    const files = [...walk('src'), ...walk('e2e')].filter((f) => /\.(tsx?|css)$/.test(f) && !isTest(f));
    const bad = files.filter((f) => /[٠-٩۰-۹]/.test(read(f)));
    expect(bad).toEqual([]);
  });

  it('no locale formatter that would turn digits Eastern', () => {
    const files = walk('src').filter((f) => /\.tsx?$/.test(f) && !isTest(f));
    const bad = files.filter((f) => /toLocale(String|DateString|TimeString)\(\s*['"`]ar|Intl\.(NumberFormat|DateTimeFormat)\(\s*['"`]ar/.test(read(f)));
    expect(bad).toEqual([]);
  });

  it('amounts are grouped and padded by string, with ASCII digits only', () => {
    expect(formatDecimalString('1234567.5')).toBe('1,234,567.50');
    expect(formatDecimalString('-1234.567', 2)).toBe('-1,234.56');
    expect(formatDecimalString('12', 0)).toBe('12');
    expect(groupDigits('1000')).toBe('1,000');
    expect(formatDecimalString('141.000000', 6)).toBe('141.000000');
    expect(/^[\x20-\x7e]+$/.test(formatDecimalString('9876543210.12'))).toBe(true);
  });
});
