import { describe, expect, it } from 'vitest';
import { ratePerUnit, readProviderAnswer } from '@/core/rates/refresh-job';
import { dayIn, parseList } from '@/core/rates/rates';

describe('the provider answer is read strictly', () => {
  const good = { result: 'success', base_code: 'USD', rates: { USD: 1, JOD: 0.709, EUR: 0.93, b4d: 3, XXX: -1, YYY: 0, ZZZ: 'x' } };

  it('keeps positive finite rates for real codes and drops the rest', () => {
    const a = readProviderAnswer(good)!;
    expect(a.baseCode).toBe('USD');
    expect([...a.rates.keys()].sort()).toEqual(['EUR', 'JOD', 'USD']);
  });

  it('refuses a shape it does not know', () => {
    expect(readProviderAnswer(null)).toBeNull();
    expect(readProviderAnswer({ rates: { JOD: 1 } })).toBeNull();
    expect(readProviderAnswer({ base_code: 'USD', rates: {} })).toBeNull();
    expect(readProviderAnswer({ base_code: 'US', rates: { JOD: 1 } })).toBeNull();
    expect(readProviderAnswer('x')).toBeNull();
  });

  it('turns provider numbers into decimals from their own digits, even tiny ones', () => {
    const a = readProviderAnswer({ base_code: 'USD', rates: { SYP: 1e-7, JOD: '0.709' } })!;
    expect(a.rates.get('SYP')!.toString()).toBe('0.0000001');
    expect(a.rates.get('JOD')!.toString()).toBe('0.709');
  });

  it('base units per one unit of a currency: the provider quotes against its own base', () => {
    const a = readProviderAnswer({ base_code: 'USD', rates: { JOD: 0.709, EUR: 0.9 } })!;
    // base = USD: 1 JOD = 1/0.709 USD
    expect(ratePerUnit(a, 'JOD', 'USD')!.toString()).toBe('1.410437235543');
    // base = JOD: 1 EUR = 0.709/0.9 JOD
    expect(ratePerUnit(a, 'EUR', 'JOD')!.toString()).toBe('0.787777777778');
    // the provider's own base is a currency too
    expect(ratePerUnit(a, 'USD', 'JOD')!.toString()).toBe('0.709');
    expect(ratePerUnit(a, 'AAA', 'USD')).toBeNull();
  });
});

describe('days and lists', () => {
  it('the day follows the owner’s zone, with Western digits', () => {
    const t = new Date('2026-12-10T22:30:00Z');
    expect(dayIn('UTC', t)).toBe('2026-12-10');
    expect(dayIn('Asia/Amman', t)).toBe('2026-12-11');
  });
  it('a currency list is trimmed, upper-cased and de-duplicated', () => {
    expect(parseList(' jod, SYP,jod,,x')).toEqual(['JOD', 'SYP']);
  });
});
