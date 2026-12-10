import { describe, expect, it } from 'vitest';
import { deriveTransfer } from '@/core/wallets/transfers';
import { amountInFrom, difference, rateFrom } from '@/lib/transfer-math';

describe('the live sums of the transfer and closing forms', () => {
  it('amount in = amount out × rate, half up to three places', () => {
    expect(amountInFrom('100', '1.41')).toBe('141.000');
    expect(amountInFrom('10', '1.4')).toBe('14.000');
    expect(amountInFrom('0.001', '0.5')).toBe('0.001'); // 0.0005 rounds up
    expect(amountInFrom('1', '0.0004')).toBe('0.000');
    expect(amountInFrom('100.5', '3.333333333333')).toBe('335.000');
    expect(amountInFrom('abc', '1')).toBeNull();
    expect(amountInFrom('1.2345', '1')).toBeNull();
  });
  it('rate = amount in ÷ amount out, twelve places, trailing zeros dropped', () => {
    expect(rateFrom('100', '141.2')).toBe('1.412');
    expect(rateFrom('3', '10')).toBe('3.333333333333');
    expect(rateFrom('0', '10')).toBeNull();
  });
  it('the difference is signed and exact', () => {
    expect(difference('95', '100')).toBe('-5.000');
    expect(difference('100.5', '100')).toBe('0.500');
    expect(difference('0', '-2.5')).toBe('2.500');
    expect(difference('1', 'x')).toBeNull();
  });
  it('digits typed on an Arabic keyboard are read', () => {
    expect(amountInFrom('١٠٠', '1.41')).toBe('141.000');
  });
  it('the form and the server agree', () => {
    for (const [out, rate] of [['100', '1.41'], ['100.5', '3.333333333333'], ['0.001', '0.5'], ['7', '0.0001']] as const) {
      expect(amountInFrom(out, rate)).toBe(deriveTransfer({ amountOut: out, rate, sameCurrency: false }).amountIn.toFixed(3));
    }
    for (const [out, inn] of [['100', '141.2'], ['3', '10'], ['7', '0.001']] as const) {
      expect(rateFrom(out, inn)).toBe(deriveTransfer({ amountOut: out, amountIn: inn, sameCurrency: false }).rate.toString());
    }
  });
});
