import { describe, expect, it } from 'vitest';
import { isTest, read, walk } from '../helpers/files';

/**
 * «منظّم أكتر» (28/12): how a screen looks comes from `globals.css` — the spacing scale (`.stack` · `.stack-sm` · `.stack-xs` ·
 * `.pt` · `.mt` · `.hrow` …) and named pieces — not typed into each screen. 308 inline styles went down to 9 (step 3a, then 3b).
 * What is left is a value only known at run time; each file that may hold one is listed below with why.
 * Never raise these numbers: add a class to `globals.css` instead.
 */
const ALLOWED: Record<string, { max: number; why: string }> = {
  'src/components/screens/ThemePicker.tsx': { max: 4, why: 'each theme’s swatch is drawn in that theme’s own colours' },
  'src/components/screens/AnalyticsFrame.tsx': { max: 1, why: 'a bar’s width is its figure' },
  'src/components/screens/RecipeBuilder.tsx': { max: 1, why: 'the dragged line follows the finger' },
  'src/components/screens/SalesChart.tsx': { max: 1, why: 'the tooltip stands where the finger is' },
  'src/components/ui/ProductTile.tsx': { max: 1, why: 'the tile’s hue comes from the product’s name' },
};

const screens = () => [...walk('src/app'), ...walk('src/components')].filter((f) => f.endsWith('.tsx') && !isTest(f));
// Any `style={…}` — an object, or one chosen by a condition (`style={x ? {…} : undefined}`).
const count = (src: string) => (src.match(/\bstyle=\{/g) ?? []).length;
const norm = (f: string) => f.replace(/\\/g, '/').replace(/^.*?(src\/)/, '$1');

describe('inline styles only where a value is known at run time', () => {
  it('no screen types a style, except the few listed with their reason', () => {
    const over = screens()
      .map((f) => ({ f: norm(f), n: count(read(f)) }))
      .filter(({ f, n }) => n > (ALLOWED[f]?.max ?? 0))
      .map(({ f, n }) => `${f}: ${n}`);
    expect(over).toEqual([]);
  });

  it('every file on the allow-list still exists (a renamed one must leave the list)', () => {
    const all = new Set(screens().map(norm));
    expect(Object.keys(ALLOWED).filter((f) => !all.has(f))).toEqual([]);
  });

  it('the spacing a class now gives is never typed inline again', () => {
    // A bare grid gap, or one with the top padding/margin/rule that `.pt` · `.mt` · `.split` give.
    const typed = /style=\{\{\s*display: 'grid', gap: \d+(, (paddingTop|marginTop): \d+|, borderTop: '[^']*', paddingTop: \d+)?\s*\}\}/;
    expect(screens().filter((f) => typed.test(read(f)))).toEqual([]);
  });
});
