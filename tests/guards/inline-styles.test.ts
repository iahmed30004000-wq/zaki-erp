import { describe, expect, it } from 'vitest';
import { isTest, read, walk } from '../helpers/files';

/**
 * «منظّم أكتر» (28/12): spacing comes from the sheet's scale (`.stack` · `.stack-sm` · `.stack-xs` · `.pt` · `.mt` · `.hrow` …),
 * not typed into each screen. 308 inline styles went down to 83; this number may only go DOWN. Lower it when
 * a screen is tidied; never raise it — add a class to `globals.css` instead.
 */
const CEILING = 83;

const screens = () => [...walk('src/app'), ...walk('src/components')].filter((f) => f.endsWith('.tsx') && !isTest(f));
const count = (src: string) => (src.match(/style=\{\{/g) ?? []).length;

describe('inline styles only shrink', () => {
  it(`at most ${CEILING} inline styles across the screens`, () => {
    const total = screens().reduce((n, f) => n + count(read(f)), 0);
    expect(total).toBeLessThanOrEqual(CEILING);
  });

  it('the spacing a class now gives is never typed inline again', () => {
    // A bare grid gap, or one with the top padding/margin/rule that `.pt` · `.mt` · `.split` give.
    const typed = /style=\{\{\s*display: 'grid', gap: \d+(, (paddingTop|marginTop): \d+|, borderTop: '[^']*', paddingTop: \d+)?\s*\}\}/;
    expect(screens().filter((f) => typed.test(read(f)))).toEqual([]);
  });
});
