/**
 * PORTED — attribution (AGENTS.md §2).
 * Source repo: iahmed30004000-wq/zaki-ai-OSM · path: src/lib/system-themes.test.ts · commit: 7cc5527
 * Adapted: the parts that read the OMS stylesheet and sidebar are not carried over; the palette/contrast gates are.
 */
import { describe, expect, it } from 'vitest';
import {
  CHART_SERIES,
  DEFAULT_THEME,
  SYSTEM_THEMES,
  THEME_CHOICES,
  SYS_VARS,
  sanitizeTheme,
  themeByKey,
} from './themes';

/**
 * THREE LOOKS, ONE MEANING PER COLOUR.
 *
 * People here work at speed and read colour before they read words. A theme
 * that made red mean something else in the dark palette would make somebody
 * miss a late shipment at four in the afternoon because they switched theme
 * at lunch. So the surfaces move and the meanings do not, and that is what
 * is actually tested below — not that the palettes are pretty.
 */


/** Very rough hue of a hex, 0–360. Enough to tell red from green. */
function hue(hex: string): number {
  const r = parseInt(hex.slice(1, 3), 16) / 255;
  const g = parseInt(hex.slice(3, 5), 16) / 255;
  const b = parseInt(hex.slice(5, 7), 16) / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  if (max === min) return 0;
  const d = max - min;
  let h: number;
  if (max === r) h = ((g - b) / d) % 6;
  else if (max === g) h = (b - r) / d + 2;
  else h = (r - g) / d + 4;
  return (h * 60 + 360) % 360;
}

/** Relative luminance, for contrast. */
function luminance(hex: string): number {
  const channel = (v: number) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  const r = channel(parseInt(hex.slice(1, 3), 16));
  const g = channel(parseInt(hex.slice(3, 5), 16));
  const b = channel(parseInt(hex.slice(5, 7), 16));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

const contrast = (a: string, b: string) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};

describe('the palettes', () => {
  it('there are fourteen palettes, and the default is one of them', () => {
    // Three were the product's own; eight are the owner's, from his PC
    // application; the twelfth, «ساحل النيون», is the one with photographs
    // (21/10). Every gate below runs over all of them.
    // 18/11/2026 (R1): 13 → 14. The fourteenth is «نظيف» (`clean`): a light page, a dark
    // menu, one colour — added to the END of the list, beside no other palette's values
    // (`a-clean-palette.test.tsx` holds the thirteen older ones byte for byte), and it is
    // not the default, not an automatic pick and not the new staff's look (that is R5).
    expect(SYSTEM_THEMES).toHaveLength(14);
    expect(themeByKey(DEFAULT_THEME).key).toBe(DEFAULT_THEME);
  });

  /** Everything in the list that is a colour. The rest is depth. */
  const DEPTH = ['shadow-raised', 'shadow-overlay'];

  it('every theme defines every colour — a missing one renders invisible text', () => {
    for (const theme of SYSTEM_THEMES) {
      for (const name of SYS_VARS) {
        if (DEPTH.includes(name)) continue;
        expect(theme.vars[name], `${theme.key}: --sys-${name}`).toMatch(/^#[0-9a-f]{6}$/i);
      }
    }
  });

  it('and every theme has its own depth, because a shadow is not portable', () => {
    // A 10%-black shadow is a soft edge on white and is literally nothing
    // on a near-black page. One shadow for three themes means one theme
    // where the cards do not separate from the page at all.
    for (const theme of SYSTEM_THEMES) {
      for (const name of DEPTH) {
        expect(theme.vars[name], `${theme.key}: --sys-${name}`).toMatch(/\d+px .*rgb\(/);
      }
    }
    const resting = SYSTEM_THEMES.map((t) => t.vars['shadow-raised']);
    expect(new Set(resting).size, 'الأقلمة الثلاث تتقاسم ظلاً واحداً').toBe(SYSTEM_THEMES.length);
  });

  it('and defines nothing extra, so a stray variable cannot hide unused', () => {
    for (const theme of SYSTEM_THEMES) {
      expect(Object.keys(theme.vars).sort()).toEqual([...SYS_VARS].sort());
    }
  });
});

describe('a colour means the same thing in all three', () => {
  it('destructive is red everywhere — late, or money lost', () => {
    for (const theme of SYSTEM_THEMES) {
      const h = hue(theme.vars.destructive);
      expect(h < 25 || h > 335, `${theme.key}: ${theme.vars.destructive}`).toBe(true);
    }
  });

  it('success is green everywhere — collected', () => {
    for (const theme of SYSTEM_THEMES) {
      const h = hue(theme.vars.success);
      expect(h, `${theme.key}: ${theme.vars.success}`).toBeGreaterThan(90);
      expect(h, `${theme.key}: ${theme.vars.success}`).toBeLessThan(175);
    }
  });

  it('warning is amber everywhere — needs attention', () => {
    for (const theme of SYSTEM_THEMES) {
      const h = hue(theme.vars.warning);
      expect(h, `${theme.key}: ${theme.vars.warning}`).toBeGreaterThan(20);
      expect(h, `${theme.key}: ${theme.vars.warning}`).toBeLessThan(60);
    }
  });

  it('and none of the four semantic colours is reused for another', () => {
    for (const theme of SYSTEM_THEMES) {
      const four = [theme.vars.primary, theme.vars.destructive, theme.vars.success, theme.vars.warning];
      expect(new Set(four).size, theme.key).toBe(4);
    }
  });
});

describe('legible in the theme it lives in', () => {
  const READABLE = 4.5;
  const LARGE = 3;

  it('body text on the page, and on a card', () => {
    for (const theme of SYSTEM_THEMES) {
      expect(contrast(theme.vars.foreground, theme.vars.background), `${theme.key} page`).toBeGreaterThan(READABLE);
      expect(contrast(theme.vars.foreground, theme.vars.card), `${theme.key} card`).toBeGreaterThan(READABLE);
    }
  });

  it('a heading on a card', () => {
    for (const theme of SYSTEM_THEMES) {
      expect(contrast(theme.vars.heading, theme.vars.card), theme.key).toBeGreaterThan(READABLE);
    }
  });

  /**
   * AND THE DIM TEXT, WHICH NOBODY WAS CHECKING.
   *
   * This file already asked about `foreground`, `heading`, the button's
   * label and the sidebar — and never about the two tones that paint the
   * SMALL text: a KPI's caption, a date under a row, «هامش الربح».
   *
   * A browser measured them at 4.06, 2.79 and 2.50 against the surface they
   * sit on. Three themes, all failing, for a year, because a guard that
   * covers four pairs reads as a guard that covers contrast.
   *
   * BOTH TONES, ON ALL THREE SURFACES a card can be. `--sys-muted` is the
   * dimmer of the two and it is still TEXT — dim is a hierarchy, not a
   * licence to be unreadable. Anything genuinely decorative uses an icon's
   * colour or a border token, neither of which is asked about here.
   */
  it('the dim text, on every surface it is allowed to sit on', () => {
    for (const theme of SYSTEM_THEMES) {
      for (const tone of ['muted', 'muted-foreground'] as const) {
        for (const on of ['card', 'surface', 'background'] as const) {
          expect(
            contrast(theme.vars[tone], theme.vars[on]),
            `${theme.key}: ${tone} على ${on}`
          ).toBeGreaterThan(READABLE);
        }
      }
    }
  });

  /** And the dimmer tone stays visibly dimmer, or the hierarchy is a lie. */
  it('and the two dim tones are still two', () => {
    for (const theme of SYSTEM_THEMES) {
      expect(
        theme.vars.muted.toLowerCase(),
        `${theme.key}: النبرتان الباهتتان صارتا واحدة`
      ).not.toBe(theme.vars['muted-foreground'].toLowerCase());
    }
  });

  it('the label on the action button', () => {
    for (const theme of SYSTEM_THEMES) {
      expect(
        contrast(theme.vars['primary-foreground'], theme.vars.primary),
        `${theme.key}: the button's own text`
      ).toBeGreaterThan(LARGE);
    }
  });
  it('the menu that is on every screen, in every theme', () => {
    for (const theme of SYSTEM_THEMES) {
      expect(
        contrast(theme.vars['sidebar-foreground'], theme.vars.sidebar),
        `${theme.key}: قائمةٌ لا تُقرأ`
      ).toBeGreaterThan(READABLE);
      // The item you are standing on, which is the filled one.
      expect(
        contrast(theme.vars['primary-foreground'], theme.vars.primary),
        `${theme.key}: العنصر الحالي في القائمة`
      ).toBeGreaterThan(READABLE);
      // And hovering must not take the label somewhere unreadable.
      expect(
        contrast(theme.vars.heading, theme.vars['primary-soft']),
        `${theme.key}: التمرير فوق عنصر يخفي اسمه`
      ).toBeGreaterThan(READABLE);
    }
  });

  /**
   * 18/11/2026 (R4) — THE MENU'S OWN FIVE, MEASURED ON THE MENU.
   *
   * The menu borrowed five content colours (the tagline, the «AI», the
   * dividers, the hover wash, the label on hover). On «نظيف» — a light page
   * with a dark menu — the reviewer measured them at 2.07, 2.34 and 1.34:1.
   * Each now has a menu token, and each is pinned against the surface it is
   * drawn on in the menu, not on the page.
   */
  it('the menu’s own quiet text, accent and hover are readable on the menu, in every theme', () => {
    for (const theme of SYSTEM_THEMES) {
      const v = theme.vars;
      for (const text of ['sidebar-foreground', 'sidebar-muted', 'sidebar-accent'] as const) {
        expect(contrast(v[text], v.sidebar), `${theme.key}: ${text} على القائمة`).toBeGreaterThan(READABLE);
      }
      for (const text of ['sidebar-heading', 'sidebar-foreground'] as const) {
        expect(contrast(v[text], v['sidebar-hover']), `${theme.key}: ${text} على التمرير`).toBeGreaterThan(READABLE);
      }
    }
  });

  it('and the three looks the owner named are measured by name, so a palette list cannot drop one', () => {
    for (const key of ['clean', 'ops', 'islamic-epic']) {
      const v = themeByKey(key).vars;
      expect(themeByKey(key).key).toBe(key);
      expect(contrast(v['sidebar-muted'], v.sidebar), key).toBeGreaterThan(READABLE);
      expect(contrast(v['sidebar-accent'], v.sidebar), key).toBeGreaterThan(READABLE);
      expect(contrast(v['sidebar-foreground'], v['sidebar-hover']), key).toBeGreaterThan(READABLE);
    }
  });

  it('and each semantic colour against the surface it is drawn on', () => {
    for (const theme of SYSTEM_THEMES) {
      expect(contrast(theme.vars.destructive, theme.vars['destructive-soft']), theme.key).toBeGreaterThan(LARGE);
      expect(contrast(theme.vars.success, theme.vars['success-soft']), theme.key).toBeGreaterThan(LARGE);
      expect(contrast(theme.vars.warning, theme.vars['warning-soft']), theme.key).toBeGreaterThan(LARGE);
    }
  });
});
describe('what it refuses', () => {
  it('a key this build does not know becomes the default, never nothing', () => {
    expect(sanitizeTheme('midnight')).toBe(DEFAULT_THEME);
    expect(sanitizeTheme(null)).toBe(DEFAULT_THEME);
    expect(sanitizeTheme(42)).toBe(DEFAULT_THEME);
  });
});


describe('the fourteen are the ones the plan names', () => {
  it('day only (the owner, 1/1/2027): no dark palette is offered, and one saved before opens on the default', () => {
    expect(THEME_CHOICES.map((t) => t.key)).toEqual(['day', 'calm', 'islamic-calm', 'sea', 'lux', 'clean']);
    for (const key of ['auto', ...SYSTEM_THEMES.filter((t) => t.dark).map((t) => t.key)]) expect(sanitizeTheme(key), key).toBe(DEFAULT_THEME);
    for (const t of THEME_CHOICES) expect(sanitizeTheme(t.key)).toBe(t.key);
  });

  it('has six chart series per theme', () => {
    for (const theme of SYSTEM_THEMES) for (const c of CHART_SERIES) expect(theme.vars[c]).toMatch(/^#[0-9a-f]{6}$/i);
  });

  it('keeps the plan’s keys', () => {
    expect(SYSTEM_THEMES.map((t) => t.key)).toEqual([
      'ops', 'day', 'calm', 'cyber', 'islamic-epic', 'islamic-calm', 'space', 'sea', 'city90', 'neon-coast', 'layl', 'epic', 'lux', 'clean',
    ]);
  });
});
