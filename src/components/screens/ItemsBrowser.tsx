'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useActionState, useState } from 'react';
import { EmptyState } from '@/components/ui/DataTable';
import { FilterBar } from '@/components/ui/FilterBar';
import { Sheet } from '@/components/ui/Sheet';
import { type View, Viewable } from '@/components/ui/ViewSwitch';
import type { ItemState } from '@/app/(app)/stock/items/actions';
import type { ItemRow } from '@/core/items/items';
import { SOURCING, SOURCING_LABEL, type Kind, type Sourcing } from '@/core/items/labels';

export interface ItemsQuery { tab: Kind; q: string; sourcing: string; category: string; needsLink: boolean; test: boolean; stopped: boolean }
export interface Opt { id: string; label: string }

const paramsOf = (q: ItemsQuery): string => {
  const p = new URLSearchParams();
  if (q.tab === 'MATERIAL') p.set('tab', 'materials');
  if (q.q) p.set('q', q.q);
  if (q.sourcing) p.set('sourcing', q.sourcing);
  if (q.category) p.set('category', q.category);
  if (q.needsLink) p.set('needsLink', '1');
  if (q.test) p.set('test', '1');
  if (q.stopped) p.set('stopped', '1');
  const s = p.toString();
  return s ? `?${s}` : '';
};

/** The list of items: two tabs, a search, two chips and the rest under «فلاتر», in the person's chosen view. */
export function ItemsBrowser({ rows, query, initialView, units, categories, canEdit, create }: {
  rows: ItemRow[];
  query: ItemsQuery;
  initialView: View;
  units: Opt[];
  categories: (Opt & { kind: string })[];
  canEdit: boolean;
  create: (prev: ItemState, fd: FormData) => Promise<ItemState>;
}) {
  const router = useRouter();
  const go = (patch: Partial<ItemsQuery>) => router.push(`/stock/items${paramsOf({ ...query, ...patch })}`);
  const chips = [
    ...(query.tab === 'PRODUCT' ? [{ id: 'needsLink', label: 'بدّه ربط', active: query.needsLink }] : []),
    { id: 'test', label: 'تجريبي', active: query.test },
    ...(query.tab === 'PRODUCT' ? SOURCING.map((s) => ({ id: `s:${s}`, label: SOURCING_LABEL[s], active: query.sourcing === s })) : []),
    ...categories.filter((c) => c.kind === 'BOTH' || c.kind === query.tab).map((c) => ({ id: `c:${c.id}`, label: c.label, active: query.category === c.id })),
    { id: 'stopped', label: 'مع الموقوف', active: query.stopped },
  ];
  const toggle = (id: string) => {
    if (id === 'needsLink') go({ needsLink: !query.needsLink });
    else if (id === 'test') go({ test: !query.test });
    else if (id === 'stopped') go({ stopped: !query.stopped });
    else if (id.startsWith('s:')) go({ sourcing: query.sourcing === id.slice(2) ? '' : id.slice(2) });
    else if (id.startsWith('c:')) go({ category: query.category === id.slice(2) ? '' : id.slice(2) });
  };
  const [q, setQ] = useState(query.q);
  const marks = (r: ItemRow) => (
    <span className="btn-row">
      {r.kind === 'PRODUCT' && <span className="chip">{SOURCING_LABEL[r.sourcing as Sourcing]}</span>}
      {r.isSample && <span className="chip chip-warn">عيّنة تجريبية</span>}
      {r.isTest && <span className="chip">تجريبي</span>}
      {!r.isActive && <span className="chip chip-bad">موقوف</span>}
      {r.kind === 'PRODUCT' && r.links === 0 && <span className="chip chip-warn">بدّه ربط</span>}
    </span>
  );
  // The stock figures wait for the stock itself (phase 3): until then they say so instead of showing a made-up zero.
  const card = (r: ItemRow) => (
    <Link className="card item-card stack-sm" href={`/stock/items/${r.id}`}>
      <h2>{r.name}</h2>
      <p className="note"><bdi dir="ltr">{r.sku}</bdi> · {r.unitName}{r.categoryName ? ` · ${r.categoryName}` : ''}</p>
      {marks(r)}
      <p className="note">الكل — · متاح —</p>
    </Link>
  );
  const row = (r: ItemRow) => (
    <>
      <Link className="grow" href={`/stock/items/${r.id}`}>
        <b>{r.name}</b>
        <br />
        <small className="note"><bdi dir="ltr">{r.sku}</bdi> · {r.unitName}</small>
      </Link>
      {marks(r)}
    </>
  );
  const tools = (
    <>
      <form className="tools-find" onSubmit={(e) => { e.preventDefault(); go({ q: q.trim() }); }} role="search">
        <input className="input flex1" type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="دوّر بالاسم أو الرمز" aria-label="دوّر بالاسم أو الرمز" />
        <button type="submit" className="btn">دوّر</button>
      </form>
      <FilterBar level={[]} chips={chips} onToggle={toggle} />
    </>
  );
  return (
    <>
      {canEdit && <div className="page-act"><NewItem tab={query.tab} units={units} categories={categories} create={create} /></div>}
      <div className="seg" role="group" aria-label="نوع الصنف">
        <button type="button" aria-pressed={query.tab === 'PRODUCT'} onClick={() => go({ tab: 'PRODUCT', sourcing: '', needsLink: false })}>منتجات</button>
        <button type="button" aria-pressed={query.tab === 'MATERIAL'} onClick={() => go({ tab: 'MATERIAL', sourcing: '', needsLink: false })}>مواد وإكسسوارات</button>
      </div>
      {rows.length === 0 && <div className="tools">{tools}</div>}
      {rows.length === 0 ? (
        <EmptyState title={query.tab === 'PRODUCT' ? 'ما في منتجات' : 'ما في مواد'} sentence={query.tab === 'PRODUCT' ? 'اربط مدير الطلبات من «الربط» وبتنعمل أصناف لحالها، أو أضف صنف.' : 'أضف أول مادة أو إكسسوار من «صنف جديد».'} />
      ) : (
        <Viewable tools={tools} screen="stock/items" initial={initialView} items={rows} id={(r) => r.id} card={card} row={row} title={(r) => r.name} label="الأصناف" />
      )}
    </>
  );
}

function NewItem({ tab, units, categories, create }: { tab: Kind; units: Opt[]; categories: (Opt & { kind: string })[]; create: (prev: ItemState, fd: FormData) => Promise<ItemState> }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [state, act, pending] = useActionState<ItemState, FormData>(async (p, fd) => {
    const r = await create(p, fd);
    if (r.ok && r.id) { setOpen(false); router.push(`/stock/items/${r.id}`); }
    return r;
  }, {});
  return (
    <>
      <button type="button" className="btn btn-primary" onClick={() => setOpen(true)}>صنف جديد</button>
      {open && (
        <Sheet title="صنف جديد" onClose={() => setOpen(false)}>
          <form action={act} className="stack">
            <div className="field"><label htmlFor="ni-name">الاسم</label><input id="ni-name" name="name" className="input" required autoComplete="off" /></div>
            <div className="field">
              <label htmlFor="ni-kind">النوع</label>
              <select id="ni-kind" name="kind" className="select" defaultValue={tab}>
                <option value="PRODUCT">منتج</option>
                <option value="MATERIAL">مادة أو إكسسوار</option>
              </select>
            </div>
            <div className="field">
              <label htmlFor="ni-sourcing">كيف بيجي المنتج</label>
              <select id="ni-sourcing" name="sourcing" className="select" defaultValue="IN_HOUSE">
                {SOURCING.map((s) => <option key={s} value={s}>{SOURCING_LABEL[s]}</option>)}
              </select>
            </div>
            <div className="field">
              <label htmlFor="ni-unit">الوحدة</label>
              <select id="ni-unit" name="unitId" className="select" defaultValue="">
                <option value="">الوحدة المعتادة</option>
                {units.map((u) => <option key={u.id} value={u.id}>{u.label}</option>)}
              </select>
            </div>
            <div className="field">
              <label htmlFor="ni-cat">التصنيف</label>
              <select id="ni-cat" name="categoryId" className="select" defaultValue="">
                <option value="">بدون</option>
                {categories.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}
              </select>
            </div>
            <div className="field"><label htmlFor="ni-sku">الرمز (اختياري)</label><input id="ni-sku" name="sku" className="input" dir="ltr" autoComplete="off" /></div>
            {state.error && <p className="err" role="alert">{state.error}</p>}
            <button className="btn btn-primary" type="submit" disabled={pending}>{pending ? 'لحظة…' : 'أضف'}</button>
          </form>
        </Sheet>
      )}
    </>
  );
}
