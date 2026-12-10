import { ItemsBrowser, type ItemsQuery } from '@/components/screens/ItemsBrowser';
import { requirePermission } from '@/core/auth/guard';
import { db } from '@/core/db';
import { listItems } from '@/core/items/items';
import { SOURCING, type Sourcing } from '@/core/items/labels';
import { viewOf } from '@/core/layout/store';
import { createItemAction } from './actions';

// Clarity check. Seen first: two tabs (products · materials and accessories), a search, two chips, and each item with its name and a word or two · Behind a tap: «فلاتر (n)», the new-item sheet, the item itself.
export default async function ItemsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const me = await requirePermission('items.view');
  const sp = await searchParams;
  const one = (k: string) => (typeof sp[k] === 'string' ? (sp[k] as string) : '');
  const query: ItemsQuery = {
    tab: one('tab') === 'materials' ? 'MATERIAL' : 'PRODUCT',
    q: one('q'),
    sourcing: (SOURCING as readonly string[]).includes(one('sourcing')) ? one('sourcing') : '',
    category: one('category'),
    needsLink: one('needsLink') === '1',
    test: one('test') === '1',
    stopped: one('stopped') === '1',
  };
  const [rows, view, units, categories] = await Promise.all([
    listItems(db, {
      tab: query.tab,
      q: query.q,
      sourcing: (query.sourcing || undefined) as Sourcing | undefined,
      categoryId: query.category || undefined,
      needsLink: query.needsLink || undefined,
      // The tests stay out of the owner's day unless asked for.
      test: query.test ? true : false,
      includeStopped: query.stopped,
    }),
    viewOf(db, me.id, 'stock/items'),
    db.unit.findMany({ where: { isActive: true }, orderBy: { name: 'asc' }, select: { id: true, name: true } }),
    db.category.findMany({ where: { isActive: true }, orderBy: { name: 'asc' }, select: { id: true, name: true, kind: true } }),
  ]);
  return (
    <div className="page">
      <div className="page-head">
        <h1>الأصناف</h1>
        <p>المنتجات والمواد اللي بتتخزّن وبتتجمّع. «الكل» و«متاح» بيظهروا لما يبلّش المخزون.</p>
      </div>
      <ItemsBrowser
        rows={rows}
        query={query}
        initialView={view}
        units={units.map((u) => ({ id: u.id, label: u.name }))}
        categories={categories.map((c) => ({ id: c.id, label: c.name, kind: c.kind }))}
        canEdit={me.permissions.has('items.manage')}
        create={createItemAction}
      />
    </div>
  );
}
