import Link from 'next/link';
import { requirePermission } from '@/core/auth/guard';
import { db } from '@/core/db';
import { formatDecimalString } from '@/core/money/format';
import { isDay } from '@/core/rates/rates';
import { MOVE_LABELS, listMoves } from '@/core/stock/moves';

const fig = (v: string, places = 3) => formatDecimalString(v, places).replace(/(\.\d*?)0+$/, '$1').replace(/\.$/, '');

// Clarity check. Seen first: the stock moves, one line each (what happened, the item, the count, the day) · Behind a tap: «فلاتر» (type, warehouse, item, period) and «تفاصيل» (the batch, the warehouse, the value for a person with the cost key).
export default async function MovesPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const me = await requirePermission('items.view');
  const sp = await searchParams;
  const one = (k: string) => (typeof sp[k] === 'string' ? (sp[k] as string) : '');
  const day = (k: string) => (isDay(one(k)) ? one(k) : '');
  const f = { type: one('type'), warehouseId: one('warehouse'), itemId: one('item'), from: day('from'), to: day('to'), before: /^\d+$/.test(one('before')) ? one('before') : '' };
  const [list, warehouses, items] = await Promise.all([
    listMoves(db, { type: f.type || undefined, warehouseId: f.warehouseId || undefined, itemId: f.itemId || undefined, from: f.from || undefined, to: f.to || undefined, before: f.before || undefined, withCost: me.permissions.has('costs.view') }),
    db.warehouse.findMany({ orderBy: { name: 'asc' }, select: { id: true, name: true } }),
    db.item.findMany({ orderBy: { name: 'asc' }, select: { id: true, name: true } }),
  ]);
  const active = [f.type, f.warehouseId, f.itemId, f.from, f.to].filter(Boolean).length;
  const qs = (extra: Record<string, string>) => new URLSearchParams(Object.entries({ type: f.type, warehouse: f.warehouseId, item: f.itemId, from: f.from, to: f.to, ...extra }).filter(([, v]) => v)).toString();
  const last = list.rows[list.rows.length - 1];
  return (
    <div className="page">
      <div className="page-head">
        <h1>حركات المخزون</h1>
        <p>كل شي دخل أو طلع أو تغيّر سعره. للقراءة بس: الغلط بيتصحح بحركة معاكسة، ما بينمسح.</p>
      </div>
      <div className="page-act"><a className="btn" href={`/api/stock/moves/export?${qs({})}`} download>نزّل الحركات كملف</a></div>
      <div className="tools">
        <details className="filters" open={active > 0}>
          <summary>فلاتر{active ? ` (${active})` : ''}</summary>
          <form method="get" className="stack pt">
            <div className="field"><label htmlFor="mv-type">النوع</label><select id="mv-type" name="type" className="select" defaultValue={f.type}><option value="">الكل</option>{Object.entries(MOVE_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></div>
            <div className="field"><label htmlFor="mv-wh">المخزن</label><select id="mv-wh" name="warehouse" className="select" defaultValue={f.warehouseId}><option value="">الكل</option>{warehouses.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}</select></div>
            <div className="field"><label htmlFor="mv-item">الصنف</label><select id="mv-item" name="item" className="select" defaultValue={f.itemId}><option value="">الكل</option>{items.map((i) => <option key={i.id} value={i.id}>{i.name}</option>)}</select></div>
            <div className="field"><label htmlFor="mv-from">من يوم</label><input id="mv-from" name="from" type="date" className="input" dir="ltr" defaultValue={f.from} /></div>
            <div className="field"><label htmlFor="mv-to">لحد يوم</label><input id="mv-to" name="to" type="date" className="input" dir="ltr" defaultValue={f.to} /></div>
            <div className="btn-row"><button className="btn" type="submit">طبّق</button>{active > 0 && <Link className="btn btn-ghost" href="/stock/moves">شيل الفلاتر</Link>}</div>
          </form>
        </details>
      </div>
      {list.rows.length === 0 ? (
        <div className="empty"><h2>ما في حركات</h2><p>أول ما تستلم دفعة بتظهر هون.</p></div>
      ) : (
        <div className="card" role="list" aria-label="الحركات">
          {list.rows.map((m) => {
            const out = m.qty.startsWith('-');
            return (
              <div key={m.id} className="mv-row" role="listitem">
                <div className="mv-main">
                  <span className="grow"><b>{m.label}</b> · {m.itemName}{m.variantLabel ? ` · ${m.variantLabel}` : ''}<br /><small className="note">{m.day}</small></span>
                  <b className={out ? 'mv-neg' : 'mv-pos'}><bdi dir="ltr">{fig(m.qty)}</bdi></b>
                </div>
                <details>
                  <summary>تفاصيل</summary>
                  <div className="stack-xs pt">
                    <p className="note">المخزن: {m.warehouseName}</p>
                    {m.batchNumber && <p className="note">الدفعة: <bdi dir="ltr">{m.batchNumber}</bdi></p>}
                    {m.valueBase !== null && <p className="note">القيمة: <bdi dir="ltr">{fig(m.valueBase)}</bdi></p>}
                  </div>
                </details>
              </div>
            );
          })}
        </div>
      )}
      {list.more && last && <div className="btn-row"><Link className="btn" href={`/stock/moves?${qs({ before: last.seq })}`}>أقدم</Link></div>}
    </div>
  );
}
