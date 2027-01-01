import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { NAV_GROUPS, NAV_ITEMS } from '@/core/layout/registry';

/**
 * THE MENU IS THE PLAN'S (`docs/plan/04-ui.md` §3 and §5): its groups in the plan's order, each screen under the group §5 lists it
 * in, every screen that exists reachable from the menu, and every icon one the kit draws.
 */
const group = (id: string) => NAV_ITEMS.find((n) => n.id === id)?.group;

describe('the menu follows the plan', () => {
  it('the groups, in the plan’s order, then «أنا», then «تعرّف أكتر» (owner, 1/1)', () => {
    expect(NAV_GROUPS.map((g) => g.label)).toEqual(['الرئيسية', 'المخزون', 'المال', 'التحليلات', 'الذكاء', 'الإدارة العامة', 'الربط', 'الإدارة', 'أنا', 'تعرّف أكتر']);
  });

  it('every line is in a group that exists, and no group is empty', () => {
    const keys = new Set(NAV_GROUPS.map((g) => g.key));
    for (const n of NAV_ITEMS) expect(keys.has(n.group), n.id).toBe(true);
    for (const g of NAV_GROUPS) expect(NAV_ITEMS.some((n) => n.group === g.key), g.label).toBe(true);
  });

  it('each screen sits where §5 lists it', () => {
    expect(group('analytics')).toBe('analytics');
    expect(group('rates')).toBe('general');
    expect(group('reconcile')).toBe('stock');
    expect(group('unlinked')).toBe('stock');
    expect(group('g-stores')).toBe('general');
    expect(group('links')).toBe('links');
  });

  it('the screens once reached only by a button are in the menu, behind the key their page asks', () => {
    expect(NAV_ITEMS.find((n) => n.href === '/links/tokens')).toMatchObject({ group: 'links', permission: 'links.manage' });
    expect(NAV_ITEMS.find((n) => n.href === '/links/workspace')).toMatchObject({ group: 'links', permission: 'links.manage' });
    expect(NAV_ITEMS.find((n) => n.href === '/admin/accounting')).toMatchObject({ group: 'admin', permission: 'accounting.manage' });
  });

  it('every page under the app has a menu line or is a detail of one (a screen nobody can find is not built)', () => {
    const hrefs = new Set(NAV_ITEMS.map((n) => n.href));
    // Pages reached from a screen on purpose: a detail ([id]), a «new» sheet, a tab of the analytics, a list of the generic lists.
    const reached = (route: string) =>
      hrefs.has(route) || /\/(\[[^/]+\]|new|drafts)$/.test(route) || route.startsWith('/analytics/') || [...hrefs].some((h) => h !== '/' && route.startsWith(h + '/'));
    const root = join(process.cwd(), 'src/app/(app)');
    const pages: string[] = [];
    const walk = (dir: string, route: string) => {
      for (const e of readdirSync(dir, { withFileTypes: true })) {
        if (e.isDirectory()) walk(join(dir, e.name), e.name.startsWith('(') ? route : `${route}/${e.name}`);
        else if (e.name === 'page.tsx') pages.push(route || '/');
      }
    };
    walk(root, '');
    expect(pages.length).toBeGreaterThan(30);
    for (const r of pages) expect(reached(r), r).toBe(true);
  });

  it('every icon is one the kit draws', () => {
    const svg = readFileSync(join(process.cwd(), 'packages/zaki-ui/icons.svg'), 'utf8');
    for (const n of NAV_ITEMS) expect(svg.includes(`id="zk-${n.icon}"`), `${n.id}: ${n.icon}`).toBe(true);
    // the rail's section pictures (29/12): each exists, and no two sections share one
    for (const g of NAV_GROUPS) expect(svg.includes(`id="zk-${g.icon}"`), `${g.key}: ${g.icon}`).toBe(true);
    expect(new Set(NAV_GROUPS.map((g) => g.icon)).size).toBe(NAV_GROUPS.length);
  });

  it('no two lines of one group share an icon', () => {
    for (const g of NAV_GROUPS) {
      const icons = NAV_ITEMS.filter((n) => n.group === g.key).map((n) => n.icon);
      expect(new Set(icons).size, g.label).toBe(icons.length);
    }
  });

  it('few icons are shared: no icon on more than two lines', () => {
    const uses = new Map<string, number>();
    for (const n of NAV_ITEMS) uses.set(n.icon, (uses.get(n.icon) ?? 0) + 1);
    expect([...uses].filter(([, c]) => c > 2)).toEqual([]);
  });
});
