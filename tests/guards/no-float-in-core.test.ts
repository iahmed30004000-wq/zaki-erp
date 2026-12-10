import { describe, expect, it } from 'vitest';
import { floatsIn } from '../helpers/guards';
import { isTest, read, walk } from '../helpers/files';

describe('no floating point under src/core', () => {
  it('no parseFloat, Number( or toFixed( — money and quantities use Prisma.Decimal and src/core/money', () => {
    const files = walk('src/core', (p) => /\.tsx?$/.test(p) && !isTest(p));
    expect(files.length).toBeGreaterThan(5);
    const bad = files.flatMap((f) => floatsIn(read(f)).map((w) => `${f}: ${w}`));
    expect(bad).toEqual([]);
  });

  it('and the guard can tell: it fails on each of the three', () => {
    expect(floatsIn('const a = parseFloat(x)')).toHaveLength(1);
    expect(floatsIn('const a = Number(x)')).toHaveLength(1);
    expect(floatsIn('const a = y.toFixed(2)')).toHaveLength(1);
    expect(floatsIn('// parseFloat( in a comment\nconst a = Number.MAX_SAFE_INTEGER')).toEqual([]);
  });
});
