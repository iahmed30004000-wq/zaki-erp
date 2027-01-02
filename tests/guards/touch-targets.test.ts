import { describe, expect, it } from 'vitest';
import { LIMITS } from '@/components/ui/limits';
import { read } from '../helpers/files';

const css = read('src/app/globals.css').replace(/\/\*[\s\S]*?\*\//g, '');

/** The declared height of a rule, in px: `min-height` or `height`. */
function heightOf(selector: string): number | null {
  for (const m of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    const selectors = m[1].split(',').map((x) => x.trim());
    if (!selectors.includes(selector)) continue;
    const h = /(?:^|;|\s)(?:min-height|height)\s*:\s*(\d+)px/.exec(m[2]);
    if (h) return parseInt(h[1], 10);
  }
  return null;
}

describe('touch targets are at least 44 px', () => {
  it('the limit itself is 44', () => expect(LIMITS.tapMinPx).toBe(44));

  it.each(['.btn', '.btn-ghost', '.chipbtn', '.input', '.select', '.navitem', '.railbtn', '.check', '.seg button', '.arr button', '.explain-btn', '.combo li button', '.cf-nav'])(
    '%s declares a height of 44 px or more',
    (selector) => {
      const h = heightOf(selector);
      if (selector === '.cf-nav') return expect(/\.cf-nav\s*\{[^}]*width:\s*44px;\s*height:\s*44px/.test(css)).toBe(true);
      expect(h, `${selector} has no declared height`).not.toBeNull();
      expect(h!).toBeGreaterThanOrEqual(LIMITS.tapMinPx);
    },
  );

  it('the bottom bar slots are 44 px or more, and the wheel’s dots have a 44 px hit area', () => {
    expect(/\.bottombar a, \.bottombar button \{[^}]*min-height: 44px/.test(css)).toBe(true);
    expect(/\.cf-dots button::after \{[^}]*inset: -17px -8px/.test(css)).toBe(true); // 10 + 2×17 = 44 high
  });

  it('inputs are 16 px so a phone does not zoom on focus', () => {
    expect(/\.input, \.select, \.textarea \{[^}]*font-size: 16px/.test(css)).toBe(true);
  });
});
