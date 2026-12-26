import { describe, expect, it } from 'vitest';
import { isBelowZero } from '@/core/wallets/below-zero';
import { read } from '../helpers/files';

describe('a wallet below zero stays allowed and shows a red warning (decision 5 of 26/12)', () => {
  it('reads a balance string: a minus with a non-zero digit is below zero, «-0.000» and empty are not', () => {
    expect(isBelowZero('-12.500')).toBe(true);
    expect(isBelowZero('-0.001')).toBe(true);
    expect(isBelowZero('-0.000')).toBe(false);
    expect(isBelowZero('0.000')).toBe(false);
    expect(isBelowZero('15')).toBe(false);
    expect(isBelowZero(null)).toBe(false);
  });

  it('the wallets list and the wallet page both show it', () => {
    const list = read('src/components/screens/WalletsBrowser.tsx');
    const page = read('src/app/(app)/money/wallets/[id]/page.tsx');
    expect(list).toContain('isBelowZero(r.balance)');
    expect(list).toContain('BELOW_ZERO_CHIP');
    expect(page).toContain('isBelowZero(balance)');
    expect(page).toContain('BELOW_ZERO_NOTE');
  });
});
