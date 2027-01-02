import { describe, expect, it } from 'vitest';
import { applyLayout, BOTTOM_SLOTS, bottomBar, EMPTY_LAYOUT, parseLayout, resolveLayout } from '@/core/layout/arrangement';
import { NAV_ITEMS, surfaces, visibleNav } from '@/core/layout/registry';
import { ALL_PERMISSION_KEYS } from '@/core/permissions/catalog';

const E = (...ids: string[]) => ids.map((id) => ({ id }));
const ids = (l: { id: string }[]) => l.map((x) => x.id);

describe('arranging the menu is cosmetic', () => {
  it('orders, hides and pins what it is given — and cannot add an entry', () => {
    const menu = E('a', 'b', 'c', 'd');
    const out = applyLayout(menu, { order: ['c', 'a', 'zzz'], hidden: ['b'], pinned: [] });
    expect(ids(out)).toEqual(['c', 'a', 'd']);
    expect(ids(applyLayout(menu, { order: ['zzz', 'yyy'], hidden: [], pinned: [] }))).toEqual(['a', 'b', 'c', 'd']);
    expect(ids(applyLayout(menu, { order: [], hidden: [], pinned: ['d'] }))).toEqual(['d', 'a', 'b', 'c']);
  });

  it('an entry added next week shows at the end for everyone, with nobody’s layout migrated', () => {
    const stored = { order: ['b', 'a'], hidden: [], pinned: [] };
    expect(ids(applyLayout(E('a', 'b', 'new'), stored))).toEqual(['b', 'a', 'new']);
  });

  it('the person’s list wins over the base per list; the base stands where the person said nothing', () => {
    const base = { order: ['a', 'b'], hidden: ['x'], pinned: ['p'], slots: ['a', 'b'] };
    expect(resolveLayout(base, { order: ['b', 'a'], hidden: [], pinned: [] })).toEqual({ order: ['b', 'a'], hidden: ['x'], pinned: ['p'], slots: ['a', 'b'] });
    expect(resolveLayout(base, null)).toEqual(base);
    expect(resolveLayout(null, null)).toEqual(EMPTY_LAYOUT);
  });

  it('stored garbage reads as empty; duplicates and non-strings are dropped; the bar is capped', () => {
    expect(parseLayout(null)).toEqual(EMPTY_LAYOUT);
    expect(parseLayout('x')).toEqual(EMPTY_LAYOUT);
    expect(parseLayout([1, 2])).toEqual(EMPTY_LAYOUT);
    expect(parseLayout({ order: ['a', 'a', 3, '', 'b'], hidden: 'no', slots: ['1', '2', '3', '4', '5', '6'] })).toEqual({ order: ['a', 'b'], hidden: [], pinned: [], slots: ['1', '2', '3', '4'] });
  });

  it('the phone’s bottom bar holds the chosen screens the person can still open, topped up from the menu', () => {
    const menu = E('a', 'b', 'c', 'd', 'e', 'f');
    expect(ids(bottomBar(menu, { order: [], hidden: [], pinned: [], slots: ['d', 'gone', 'b'] }))).toEqual(['d', 'b', 'a', 'c']);
    expect(ids(bottomBar(menu, EMPTY_LAYOUT))).toEqual(['a', 'b', 'c', 'd']);
    expect(bottomBar(E('a'), EMPTY_LAYOUT)).toHaveLength(1);
    expect(BOTTOM_SLOTS).toBe(4);
  });
});

describe('the registry of what can be arranged', () => {
  it('every menu line is unique, and names a permission the catalogue knows (or none)', () => {
    expect(new Set(NAV_ITEMS.map((n) => n.id)).size).toBe(NAV_ITEMS.length);
    expect(new Set(NAV_ITEMS.map((n) => n.href)).size).toBe(NAV_ITEMS.length);
    for (const n of NAV_ITEMS) if (n.permission) expect(ALL_PERMISSION_KEYS, n.id).toContain(n.permission);
  });

  it('a person sees only the lines their keys allow — arranging starts from that', () => {
    expect(ids(visibleNav(new Set()))).toEqual(['mine', 'security', 'themes', 'learn']);
    expect(ids(visibleNav(new Set(['users.manage', 'dashboard.view'])))).toEqual(['home', 'mine', 'security', 'users', 'themes', 'learn']);
  });

  it('every surface has entries with unique ids', () => {
    for (const s of surfaces()) {
      expect(s.entries.length, s.surface).toBeGreaterThan(0);
      expect(new Set(s.entries.map((e) => e.id)).size, s.surface).toBe(s.entries.length);
    }
  });
});
