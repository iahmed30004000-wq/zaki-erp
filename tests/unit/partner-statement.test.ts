import { describe, expect, it } from 'vitest';
import { afterDraw, partnerLines, positionOf, shareValue, sharesProblem } from '@/core/partners/statement';
import { D } from '@/core/money/decimal';

const row = (name: string, sharePercent: unknown, isActive = true) => ({ name, sharePercent, isActive });
const p = (id: string, share: string, isActive = true) => ({ id, name: `شريك ${id}`, sharePercent: share, isActive });

describe('the shares of the partners', () => {
  it('50 / 30 / 20 save; 50 / 30 / 19 is refused with the total in the sentence', () => {
    expect(sharesProblem([row('أول', '50'), row('تاني', '30'), row('تالت', '20')])).toBeNull();
    const bad = sharesProblem([row('أول', '50'), row('تاني', '30'), row('تالت', '19')]);
    expect(bad).toMatchObject({ code: 'SHARES_NOT_100' });
    expect(bad!.error).toContain('99');
    expect(sharesProblem([row('أول', '50'), row('تاني', '30'), row('تالت', '20.01')])).toMatchObject({ code: 'SHARES_NOT_100' });
  });

  it('three thirds do not make a hundred, 33.34 + 33.33 + 33.33 do', () => {
    expect(sharesProblem([row('أ أ', '33.33'), row('ب ب', '33.33'), row('ج ج', '33.33')])).toMatchObject({ code: 'SHARES_NOT_100' });
    expect(sharesProblem([row('أ أ', '33.34'), row('ب ب', '33.33'), row('ج ج', '33.33')])).toBeNull();
  });

  it('only the ACTIVE shares count; a stopped partner keeps his number out of the total', () => {
    expect(sharesProblem([row('أول', '60'), row('تاني', '40'), row('راح', '25', false)])).toBeNull();
    expect(sharesProblem([row('راح', '100', false)])).toMatchObject({ code: 'NO_ACTIVE' });
  });

  it('a share is judged as written: no exponent, no comma, no hex, no third decimal, nothing above 100 or at zero', () => {
    for (const bad of ['1e1', '2,5', '0x10', '', ' ', 'abc', '0', '0.00', '100.01', '-5', '10.123', null, undefined, 7]) expect(shareValue(bad)).toBeNull();
    expect(shareValue('.5')!.toString()).toBe('0.5');
    expect(shareValue(' 33.33 ')!.toString()).toBe('33.33');
    expect(shareValue('100')!.toString()).toBe('100');
    expect(shareValue(D('12.5'))!.toString()).toBe('12.5');
  });

  it('names: two characters at least, not twice (spaces and case ignored), and the list is not empty', () => {
    expect(sharesProblem([])).toMatchObject({ code: 'NO_PARTNERS' });
    expect(sharesProblem([row('أ', '100')])).toMatchObject({ code: 'NAME_REQUIRED' });
    expect(sharesProblem([row('عمر  علي', '50'), row('عمر علي', '50')])).toMatchObject({ code: 'NAME_TWICE' });
    expect(sharesProblem([row('x'.repeat(61), '100')])).toMatchObject({ code: 'NAME_TOO_LONG' });
    expect(sharesProblem([row('سين', 'abc')])).toMatchObject({ code: 'SHARE_INVALID' });
  });
});

describe('the statement', () => {
  const three = [p('a', '50'), p('b', '30'), p('c', '20')];

  it('cuts the profit by the shares, the entitlements adding up to it to the cent', () => {
    const s = partnerLines({ netProfit: '1000.01', partners: three, draws: {}, places: 2 });
    expect(s.state).toBe('OK');
    expect(s.lines.map((l) => l.entitlement)).toEqual(['500.01', '300.00', '200.00']);
    expect(s.totals.entitlement).toBe('1000.01');
  });

  it('a negative balance is a debt, «مكسور عليه», and equal is not broken', () => {
    const s = partnerLines({ netProfit: '1000', partners: three, draws: { a: '450', b: '350.5', c: '200' }, places: 2 });
    const [a, b, c] = s.lines;
    expect([a!.balance, a!.broken]).toEqual(['50.00', '0.00']);
    expect([b!.balance, b!.broken]).toEqual(['-50.50', '50.50']);
    expect([c!.balance, c!.broken]).toEqual(['0.00', '0.00']);
    expect(s.totals.broken).toBe('50.50');
  });

  it('a loss gives everyone nothing, and a draw then is entirely «مكسور عليه»', () => {
    const s = partnerLines({ netProfit: '-500', partners: three, draws: { a: '10' }, places: 2 });
    expect(s.lines[0]).toMatchObject({ entitlement: '0.00', broken: '10.00' });
  });

  it('until the profit is known nothing is split and nobody is broken: the figures are «—», the draws still show', () => {
    const s = partnerLines({ netProfit: null, partners: three, draws: { a: '10' }, places: 2 });
    expect(s.profitKnown).toBe(false);
    expect(s.lines[0]).toMatchObject({ entitlement: null, balance: null, broken: null, draws: '10.00' });
    expect(s.totals).toMatchObject({ entitlement: null, broken: null, draws: '10.00' });
  });

  it('shares that do not total 100 split nothing, even with a profit', () => {
    const s = partnerLines({ netProfit: '1000', partners: [p('a', '50'), p('b', '30')], draws: { a: '10' }, places: 2 });
    expect(s.state).toBe('SHARES_NOT_100');
    expect(s.lines.every((l) => l.entitlement === null && l.broken === null)).toBe(true);
  });

  it('a stopped partner is out of the split and listed only while his draws stand', () => {
    const list = [p('a', '60'), p('b', '40'), p('gone', '25', false)];
    expect(partnerLines({ netProfit: '100', partners: list, draws: {}, places: 2 }).lines.map((l) => l.id)).toEqual(['a', 'b']);
    const s = partnerLines({ netProfit: '100', partners: list, draws: { gone: '5' }, places: 2 });
    expect(s.lines.map((l) => l.id)).toEqual(['a', 'b', 'gone']);
    expect(s.lines[2]).toMatchObject({ entitlement: '0.00', broken: '5.00' });
  });

  it('«بعد هالسحب» is the same subtraction the statement makes', () => {
    const line = { entitlement: '300.00', draws: '250.00' };
    expect(afterDraw(line, '100', 2)).toEqual({ draws: '350.00', balance: '-50.00', broken: '50.00' });
    expect(afterDraw({ entitlement: null, draws: '1' }, '1', 2)).toEqual({ draws: '2.00', balance: null, broken: null });
    expect(positionOf(D('10'), D('10'))).toMatchObject({ broken: D('0') });
  });
});
