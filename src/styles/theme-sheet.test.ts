import { describe, expect, it } from 'vitest';
import { SYS_VARS, SYSTEM_THEMES } from './themes';
import { themeSheet } from './theme-sheet';

describe('themeSheet', () => {
  it('writes every variable of the chosen theme on :root', () => {
    for (const t of SYSTEM_THEMES) {
      const css = themeSheet(t.key);
      for (const v of SYS_VARS) expect(css, `${t.key} --sys-${v}`).toContain(`--sys-${v}:`);
    }
  });
  it('«تلقائي» carries both palettes, the light one under the media query', () => {
    const css = themeSheet('auto');
    expect(css).toContain('@media (prefers-color-scheme: light)');
    expect(css.match(/--sys-background:/g)).toHaveLength(2);
  });
  it('an unknown key falls back to the default, never to nothing', () => {
    expect(themeSheet('midnight')).toContain('--sys-background:');
    expect(themeSheet(null)).toContain('--sys-background:');
  });
});
