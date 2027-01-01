import { describe, expect, it } from 'vitest';
import { SYS_VARS, SYSTEM_THEMES, THEME_CHOICES, themeByKey } from './themes';
import { themeSheet } from './theme-sheet';

describe('themeSheet', () => {
  it('writes every variable of the chosen theme on :root', () => {
    for (const t of THEME_CHOICES) {
      const css = themeSheet(t.key);
      for (const v of SYS_VARS) expect(css, `${t.key} --sys-${v}`).toContain(`--sys-${v}:`);
      expect(css).toContain(`--sys-background:${t.vars.background};`);
    }
  });
  it('day only: whatever was saved, and whatever mode the device is in, the page is light', () => {
    for (const key of ['auto', null, 'midnight', ...SYSTEM_THEMES.map((t) => t.key)]) {
      const css = themeSheet(key);
      expect(css, String(key)).toContain('color-scheme:only light');
      expect(css).not.toContain('prefers-color-scheme');
      for (const t of SYSTEM_THEMES.filter((x) => x.dark)) expect(css).not.toContain(`--sys-background:${t.vars.background};`);
    }
  });
  it('an unknown key falls back to the default, never to nothing', () => {
    expect(themeSheet('midnight')).toContain(`--sys-background:${themeByKey('clean').vars.background};`);
    expect(themeSheet(null)).toBe(themeSheet('clean'));
  });
});
