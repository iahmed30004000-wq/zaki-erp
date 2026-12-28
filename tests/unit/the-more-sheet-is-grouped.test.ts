import { describe, expect, it } from 'vitest';
import { currentHref, moreSections } from '@/core/layout/more';
import { bottomBar, EMPTY_LAYOUT } from '@/core/layout/arrangement';
import { NAV_GROUPS, NAV_ITEMS } from '@/core/layout/registry';

/**
 * «المزيد» on the phone: what the bottom bar does not hold, the pinned lines first (as the flat list had them), then the side
 * menu's own groups, each with its heading. And one line is «here» — the longest address that matches.
 */
const L = (id: string, group: string, href = `/${id}`) => ({ id, group, href });
const groups = [
  { key: 'a', label: 'ألف' },
  { key: 'b', label: 'باء' },
  { key: 'c', label: 'جيم' },
];

describe('the «more» sheet', () => {
  const all = [L('x1', 'a'), L('x2', 'a'), L('y1', 'b'), L('y2', 'b'), L('z1', 'c')];

  it('leaves out the bar’s lines, keeps the groups in the menu’s order and the lines in the arranged order', () => {
    const s = moreSections(all, [all[0]], groups, []);
    expect(s.map((x) => [x.label, x.items.map((i) => i.id)])).toEqual([
      ['ألف', ['x2']],
      ['باء', ['y1', 'y2']],
      ['جيم', ['z1']],
    ]);
  });

  it('a group whose lines are all on the bar draws no heading', () => {
    const s = moreSections(all, [all[4]], groups, []);
    expect(s.map((x) => x.label)).toEqual(['ألف', 'باء']);
  });

  it('pinned lines come first, without a heading, and are not drawn twice', () => {
    const s = moreSections(all, [], groups, ['y2', 'z1']);
    expect(s[0]).toEqual({ key: 'pinned', label: null, items: [all[3], all[4]] });
    expect(s.flatMap((x) => x.items.map((i) => i.id)).sort()).toEqual(['x1', 'x2', 'y1', 'y2', 'z1']);
  });

  it('a pinned line on the bar is not in the sheet at all', () => {
    const s = moreSections(all, [all[3]], groups, ['y2']);
    expect(s.find((x) => x.key === 'pinned')).toBeUndefined();
  });
});

describe('which line is «here»', () => {
  const hrefs = NAV_ITEMS.map((n) => n.href);
  it('the longest match: the keys page is «رموز الأنظمة», not «الأنظمة»', () => {
    expect(currentHref('/links/tokens', hrefs)).toBe('/links/tokens');
    expect(currentHref('/links', hrefs)).toBe('/links');
    expect(currentHref('/stock/items/abc', hrefs)).toBe('/stock/items');
  });
  it('home only on home', () => {
    expect(currentHref('/', hrefs)).toBe('/');
    expect(currentHref('/nowhere', hrefs)).toBeNull();
  });
});

describe('the default bottom bar did not move', () => {
  it('the lines keep their order: a role that never chose its bar sees the same four as before', () => {
    const forKeys = (keys: string[]) =>
      bottomBar(
        NAV_ITEMS.filter((n) => n.permission === null || keys.includes(n.permission)),
        EMPTY_LAYOUT
      ).map((n) => n.id);
    // An accountant-like set of keys: home, the moves and items, the analytics.
    expect(forKeys(['dashboard.view', 'items.view', 'analytics.view', 'capital.view'])).toEqual(['home', 'moves', 'items', 'analytics']);
    // A keeper-like set: home, receive, its drafts, items.
    expect(forKeys(['dashboard.view', 'batches.receive', 'items.view'])).toEqual(['home', 'receive', 'purchase-drafts', 'moves']);
  });
  it('the groups exist for every line', () => {
    const keys = new Set(NAV_GROUPS.map((g) => g.key));
    expect(NAV_ITEMS.every((n) => keys.has(n.group))).toBe(true);
  });
});
