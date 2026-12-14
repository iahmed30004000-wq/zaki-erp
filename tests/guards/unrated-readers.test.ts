import { describe, expect, it } from 'vitest';
import { read, walk } from '../helpers/files';

/**
 * Fix 1d. A ledger line may be unrated (`amountBase` NULL, migration 0021), and SQL's SUM skips NULL without a word. So any code that ADDS `amountBase` over
 * journal lines must say how many lines it could not count — it goes through `ledger/unrated` (`unratedOf` / `noteOf` / `isRated`). A new reader that sums
 * the base figure without it fails here, which is the whole point: a total never ignores an unrated line in silence.
 */
const SUM = /_sum:\s*\{[^}]*amountBase|SUM\(\s*"amountBase"\s*\)|reduce\([^)]*amountBase/g;
/** What counts the lines a sum could not: the helper calls, or a `_count` of the non-null base figures beside the sum. */
const NOTE = /unratedOf\(|unratedExpenses\(|noteOf\(|isRated\(|_count:\s*\{[^}]*amountBase/g;
/** Files whose sums are covered by ONE note over the same filter, or are proofs on rated lines on purpose — each reason is a sentence, read by the reviewer. */
const ONE_NOTE_COVERS: Record<string, string> = {  // a new sum in one of these files must be added here on purpose: `MAX_SUMS` caps how many each may hold
  'src/core/profit/by-node.ts': 'every sum reads the same accounts and period as the one `unratedOf` of the result',
  'src/core/capital/snapshot.ts': 'the integrity proofs judge the rated lines (each entry balances in them by trigger); the unrated count is its own figure `unratedLines`',
  'src/core/ledger/balance.ts': '`sumLines` carries its note; `ledgerIsBalanced` is the same proof on rated lines',
};
const MAX_SUMS: Record<string, number> = { 'src/core/profit/by-node.ts': 6, 'src/core/capital/snapshot.ts': 4, 'src/core/ledger/balance.ts': 3 };
const n = (t: string, re: RegExp) => (t.match(re) ?? []).length;

describe('a base total over journal lines always counts the lines that have no rate', () => {
  const files = walk('src').filter((f) => /\.tsx?$/.test(f) && !/\/ledger\/unrated\.ts$/.test(f));

  it('every file that sums journalLine.amountBase counts the lines without a rate at least as often as it sums', () => {
    const bad = files.filter((f) => {
      const t = read(f);
      if (!/journalLine|journal_line/.test(t)) return false;
      if (f in ONE_NOTE_COVERS) return n(t, NOTE) < 1 || n(t, SUM) > MAX_SUMS[f]!;
      const sums = n(t, SUM);
      return sums > 0 && n(t, NOTE) < sums;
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
