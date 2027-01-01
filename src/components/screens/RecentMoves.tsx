'use client';

import Link from 'next/link';
import { useState } from 'react';
import { Icon } from '@/components/ui/Icon';
import { foldArabic } from '@/core/layout/more';

export interface RecentMove {
  id: string;
  /** Newest first: 0, 1, 2… */
  order: number;
  item: string;
  sub: string;
  kind: string;
  way: 'in' | 'out' | 'price';
  warehouse: string;
  day: string;
  qty: string;
  /** The quantity without its sign as a place in the list (the smallest first), so the screen sorts without reading money. */
  rank: number;
}

const WAYS = [
  { key: 'all', label: 'الكل' },
  { key: 'in', label: 'دخل' },
  { key: 'out', label: 'طلع' },
  { key: 'price', label: 'سعر' },
] as const;
const PAGE = 6;
type SortKey = 'item' | 'day' | 'qty';

/** «آخر حركات المخزون» on the home: filter, sort and turn the pages of the latest moves. It only reads; the whole history is one press away. */
export function RecentMoves({ title, rows }: { title: string; rows: RecentMove[] }) {
  const [way, setWay] = useState<(typeof WAYS)[number]['key']>('all');
  const [q, setQ] = useState('');
  const [sort, setSort] = useState<{ key: SortKey; up: boolean }>({ key: 'day', up: false });
  const [page, setPage] = useState(0);
  const want = foldArabic(q);
  const found = rows.filter((r) => (way === 'all' || r.way === way) && (want === '' || foldArabic(`${r.item} ${r.sub} ${r.warehouse}`).includes(want)));
  const sorted = [...found].sort((a, b) => {
    const d = sort.key === 'item' ? a.item.localeCompare(b.item, 'ar') : sort.key === 'qty' ? a.rank - b.rank : b.order - a.order;
    return (sort.up ? d : -d) || a.order - b.order;
  });
  const pages = Math.max(1, Math.ceil(sorted.length / PAGE));
  const here = Math.min(page, pages - 1);
  const shown = sorted.slice(here * PAGE, here * PAGE + PAGE);
  const head = (key: SortKey, label: string, className?: string) => (
    <th scope="col" className={className} aria-sort={sort.key === key ? (sort.up ? 'ascending' : 'descending') : 'none'}>
      <button type="button" className="sortbtn" onClick={() => { setSort({ key, up: sort.key === key ? !sort.up : key === 'item' }); setPage(0); }}>
        {label}<Icon name={sort.key === key && sort.up ? 'arrow-up' : 'arrow-down'} className={sort.key === key ? 'ico on' : 'ico'} />
      </button>
    </th>
  );
  return (
    <section className="card block-card table-card" aria-label={title}>
      <div className="block-head">
        <h2>{title} <small className="note">{rows.length}</small></h2>
        {rows.length > 0 && (
          <div className="table-tools">
            <div className="pills" role="group" aria-label="فلتر">
              {WAYS.map((x) => (
                <button key={x.key} type="button" className="pill" aria-pressed={way === x.key} onClick={() => { setWay(x.key); setPage(0); }}>
                  {x.key !== 'all' && <i className={`dot dot-${x.key}`} aria-hidden="true" />}{x.label}
                  <small>{x.key === 'all' ? rows.length : rows.filter((r) => r.way === x.key).length}</small>
                </button>
              ))}
            </div>
            <div className="find">
              <Icon name="search" />
              <label htmlFor="mv-find" className="sr-only">دوّر على صنف أو مخزن</label>
              <input id="mv-find" type="search" className="input" placeholder="دوّر على صنف…" autoComplete="off" value={q} onChange={(e) => { setQ(e.target.value); setPage(0); }} />
            </div>
          </div>
        )}
      </div>
      {rows.length === 0 ? (
        <p className="block-empty">ما في حركات لسا. أول ما تستلم دفعة بتظهر هون.</p>
      ) : shown.length === 0 ? (
        <div className="block-empty">
          <p>ما في حركة متل هيك بآخر {rows.length} حركة.</p>
          <button type="button" className="btn" onClick={() => { setWay('all'); setQ(''); }}>شيل الفلتر</button>
        </div>
      ) : (
        <table className="tbl">
          <thead><tr>{head('item', 'الصنف')}<th scope="col">شو صار</th><th scope="col" className="wide">المخزن</th>{head('day', 'اليوم', 'wide')}{head('qty', 'الكمية', 'ta-end')}</tr></thead>
          <tbody>
            {shown.map((r) => (
              <tr key={r.id}>
                <td className="cell-main"><span className="cell-item"><span className="avatar avatar-sm" aria-hidden="true">{r.item.trim().charAt(0)}</span><span className="min0"><b className="ellipsis block">{r.item}</b><small className="ellipsis block">{r.sub}</small></span></span></td>
                <td><span className={r.way === 'in' ? 'chip chip-ok' : r.way === 'out' ? 'chip chip-warn' : 'chip'}>{r.kind}</span></td>
                <td className="wide">{r.warehouse}</td>
                <td className="wide"><bdi dir="ltr" className="nw">{r.day}</bdi></td>
                <td className="ta-end"><bdi dir="ltr" className="nw">{r.qty}</bdi></td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {rows.length > 0 && (
        <div className="table-foot">
          <Link href="/stock/moves" className="btn btn-ghost">كل الحركات</Link>
          <span className="grow" />
          <button type="button" className="btn btn-icon" aria-label="الصفحة اللي قبل" disabled={here === 0} onClick={() => setPage(here - 1)}><Icon name="chevron-right" /></button>
          <span className="note" aria-live="polite"><span className="sr-only">صفحة </span><bdi dir="ltr" className="nw">{here + 1}/{pages}</bdi></span>
          <button type="button" className="btn btn-icon" aria-label="الصفحة اللي بعد" disabled={here >= pages - 1} onClick={() => setPage(here + 1)}><Icon name="chevron-left" /></button>
        </div>
      )}
    </section>
  );
}
