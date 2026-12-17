import { describe, expect, it } from 'vitest';
import { isExportTab, toCsv } from '@/core/analytics/export';

describe('the CSV of an analytics tab', () => {
  it('starts with a byte-order mark, one header row, CRLF rows; quotes and commas are escaped', () => {
    const csv = toCsv(['الاسم', 'المبلغ'], [['قماش, أزرق', '12.5'], ['قال "نعم"', '-3']]);
    expect(csv.startsWith('\uFEFF')).toBe(true);
    expect(csv.slice(1)).toBe('الاسم,المبلغ\r\n"قماش, أزرق",12.5\r\n"قال ""نعم""",-3\r\n');
  });

  it('a cell that a spreadsheet would run as a formula is written with an apostrophe; a plain number (even negative) is left alone; empty = nothing', () => {
    const csv = toCsv(['a'], [['=HYPERLINK("x")'], ['+1+1'], ['@cmd'], ['-5'], ['-5.25'], [null], [undefined], [0]]);
    expect(csv.slice(1).split('\r\n')).toEqual(['a', '"\'=HYPERLINK(""x"")"', "'+1+1", "'@cmd", '-5', '-5.25', '', '', '0', '']);
  });

  it('only the five tabs of the screen can be exported', () => {
    expect(['products', 'expenses', 'ads', 'waste', 'stock'].every(isExportTab)).toBe(true);
    expect(isExportTab('wallets')).toBe(false);
    expect(isExportTab('')).toBe(false);
  });
});
