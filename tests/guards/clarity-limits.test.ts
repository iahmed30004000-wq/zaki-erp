import { renderToStaticMarkup } from 'react-dom/server';
import { createElement } from 'react';
import { describe, expect, it } from 'vitest';
import { DataTable } from '@/components/ui/DataTable';
import { FilterBar } from '@/components/ui/FilterBar';
import { LIMITS } from '@/components/ui/limits';
import { DASHBOARD_CARDS } from '@/core/layout/registry';
import { isTest, read, walk } from '../helpers/files';

describe('the clarity limits of 04-ui.md §2', () => {
  it('the numbers are the plan’s', () => {
    expect(LIMITS).toMatchObject({ largeNumbers: 1, smallNumbers: 3, cardsAboveFold: 4, cardsPerScreen: 5, tableColumnsDesktop: 5, filterChips: 2, filledButtonsPerScreen: 1 });
  });

  it('a table draws at most five columns, however many it is given', () => {
    const cols = Array.from({ length: 9 }, (_, i) => ({ id: `c${i}`, label: `عمود ${i}`, render: () => `v${i}` }));
    const html = renderToStaticMarkup(createElement(DataTable<{ id: string }>, { columns: cols, rows: [{ id: 'a' }], rowKey: (r) => r.id, empty: null }));
    expect((html.match(/<th>/g) ?? []).length).toBe(LIMITS.tableColumnsDesktop);
  });

  it('a table with no rows draws the empty state, not a bare header', () => {
    const html = renderToStaticMarkup(createElement(DataTable<{ id: string }>, { columns: [{ id: 'a', label: 'أ', render: () => '' }], rows: [], rowKey: (r) => r.id, empty: createElement('p', null, 'فاضي') }));
    expect(html).toContain('فاضي');
    expect(html).not.toContain('<th>');
  });

  it('a filter bar draws the level and at most two chips; the rest wait under «فلاتر (n)»', () => {
    const chips = ['a', 'b', 'c', 'd', 'e'].map((id, i) => ({ id, label: `شرط ${id}`, active: i === 3 }));
    const html = renderToStaticMarkup(createElement(FilterBar, { level: [{ id: 'all', label: 'الكل' }], chips, onToggle: () => {} }));
    expect(html).toContain('شرط a');
    expect(html).toContain('شرط b');
    expect(html).not.toContain('شرط c');
    expect(html).toContain('فلاتر (1)');
  });

  it('the dashboard registry never offers more blocks than the home’s own limit (owner, 1/1)', () => {
    expect(DASHBOARD_CARDS.length).toBeLessThanOrEqual(LIMITS.homeBlocks);
  });

  it('a screen file has at most one filled button — plus one for each sheet it opens, a sheet being its own layer with its own main action', () => {
    const files = [...walk('src/app'), ...walk('src/components/screens')].filter((f) => /\.tsx$/.test(f) && !isTest(f));
    const bad = files.filter((f) => {
      const src = read(f);
      const filled = (src.match(/btn btn-primary/g) ?? []).length;
      const sheets = (src.match(/<Sheet\b/g) ?? []).length;
      return filled > LIMITS.filledButtonsPerScreen + sheets;
    });
    expect(bad).toEqual([]);
  });
});
