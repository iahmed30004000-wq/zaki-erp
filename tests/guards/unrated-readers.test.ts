import { describe, expect, it } from 'vitest';
import { read, walk } from '../helpers/files';

/**
 * Fix 1d. A ledger line may be unrated (`amountBase` NULL, migration 0021), and SQL's SUM skips NULL without a word. So any code that ADDS `amountBase` over
 * journal lines must say how many lines it could not count — it goes through `ledger/unrated` (`unratedOf` / `noteOf` / `isRated`). A new reader that sums
 * the base figure without it fails here, which is the whole point: a total never ignores an unrated line in silence.
 */
const SUMS = /_sum:\s*\{[^}]*amountBase|SUM\(\s*"amountBase"\s*\)|\.amountBase\s*\)\s*;?\s*$|reduce\([^)]*amountBase/m;

describe('a base total over journal lines always counts the lines that have no rate', () => {
  const files = walk('src').filter((f) => /\.tsx?$/.test(f) && !/\/ledger\/unrated\.ts$/.test(f));

  it('every reader that sums journalLine.amountBase imports the unrated helper', () => {
    const bad = files.filter((f) => {
      const t = read(f);
      return /journalLine|journal_line/.test(t) && SUMS.test(t) && !/ledger\/unrated'|from '\.\/unrated'/.test(t);
    });
    expect(bad).toEqual([]);
  });

  it('no reader throws UNRATED to a screen through baseOf where a «—» can be shown (the doors and the totals)', () => {
    const doors = ['src/core/doors/command-snapshot.ts', 'src/core/doors/store-summary.ts'];
    for (const f of doors) expect(read(f)).not.toMatch(/\bbaseOf\(/);
  });

  it('the screens of every total draw the warning', () => {
    const need = [
      'src/app/(app)/page.tsx',
      'src/app/(app)/money/wallets/page.tsx',
      'src/app/(app)/money/partners/page.tsx',
      'src/components/screens/CapitalScreen.tsx',
      'src/components/screens/ProfitScreen.tsx',
      'src/components/screens/AnalyticsTabs.tsx',
    ];
    for (const f of need) expect(read(f), f).toMatch(/<NeedsRate\b/);
  });
});
