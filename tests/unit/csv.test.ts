import { describe, expect, it } from 'vitest';
import { isExportTab, movesCsv, toCsv } from '@/core/analytics/export';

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

  it('the moves file has a value column only for a person with the cost key', () => {
    const rows = [{ day: '2026-12-01', label: 'استلام', itemName: 'قماش', variantLabel: null, warehouseName: 'مخزن 1', batchNumber: 'B-1', qty: '5.000', valueBase: '12.500000' }];
    expect(movesCsv(rows, false).slice(1).split('\r\n')[0]).toBe('اليوم,الحركة,الصنف,اللون/المقاس,المخزن,الدفعة,الكمية');
    expect(movesCsv(rows, false)).not.toContain('12.5');
    expect(movesCsv(rows, true)).toContain('القيمة');
    expect(movesCsv(rows, true)).toContain('12.500000');
  });
});
