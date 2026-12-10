import { describe, expect, it } from 'vitest';
import { splitNet } from '@/core/statements/split';

const parts = (collected: string, fee: string, pieces: number[]) => splitNet(collected, fee, pieces.map((p, i) => ({ id: `l${i}`, pieces: p }))).map((s) => s.amount.toString());

describe('one order’s money across its products, by delivered pieces (02 §5.5)', () => {
  it('collected 30, fee 3, A × 2 and B × 1 → 18 and 9', () => {
    expect(parts('30', '3', [2, 1])).toEqual(['18', '9']);
  });
  it('10.000 over 2 + 1 pieces → 6.667 and 3.333, adding up to the whole', () => {
    const p = parts('10.000', '0', [2, 1]);
    expect(p).toEqual(['6.667', '3.333']);
  });
  it('the remainder goes to the line with the most pieces (a tie: the first)', () => {
    expect(parts('10', '0', [1, 1, 1])).toEqual(['3.334', '3.333', '3.333']);
    expect(parts('0.01', '0', [1, 3])).toEqual(['0.003', '0.007']);
  });
  it('a line that was not delivered gets nothing; an order with no delivered piece and no money has no shares', () => {
    expect(parts('12', '2', [0, 2])).toEqual(['0', '10']);
    expect(parts('0', '0', [0, 0])).toEqual(['0', '0']);
  });
  it('money with no delivered piece to carry it is refused, not guessed', () => {
    expect(() => parts('12', '2', [0, 0])).toThrow();
  });
});
