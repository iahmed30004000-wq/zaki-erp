import Link from 'next/link';
import { NewCountSheet } from '@/components/screens/NewCountSheet';
import { ProductTile } from '@/components/ui/ProductTile';
import { requireAnyPermission } from '@/core/auth/guard';
import { listSheets } from '@/core/counts/view';
import { db } from '@/core/db';
import { todayOf } from '@/core/rates/rates';
import { openAction } from './actions';

const STATUSES: { id: string; label: string }[] = [
  { id: 'OPEN', label: 'مفتوحة' },
  { id: 'SUBMITTED', label: 'مقدَّمة' },
  { id: 'APPROVED', label: 'معتمدة' },
  { id: 'VOIDED', label: 'ملغاة' },
];
const chipOf = (s: string) => (s === 'OPEN' || s === 'SUBMITTED' ? 'chip-warn' : s === 'APPROVED' ? 'chip-ok' : '');

// Clarity check. Seen first: the sheets of the chosen state (warehouse, how many counted of how many, a state chip) and the one filled button «ورقة جرد جديدة» · Behind a tap: the sheet itself (a number pad, one item at a time), the other states (مقدَّمة · معتمدة · ملغاة), the warehouse filter, «جرد افتتاحي».
export default async function CountsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const me = await requireAnyPermission(['counts.count', 'counts.approve']);
  const sp = await searchParams;
  const one = (k: string) => (typeof sp[k] === 'string' ? (sp[k] as string) : '');
  const first = me.permissions.has('counts.approve') && !me.permissions.has('counts.count') ? 'SUBMITTED' : 'OPEN';
  const status = STATUSES.some((s) => s.id === one('status')) ? one('status') : first;
  const warehouse = one('warehouse');
  const [rows, warehouses, today] = await Promise.all([
    listSheets(db, { status, warehouseId: warehouse || undefined, userId: me.id }),
    db.warehouse.findMany({ where: { isActive: true }, orderBy: { name: 'asc' }, select: { id: true, name: true } }),
    todayOf(db),
  ]);
  const href = (s: string) => `/stock/counts?${new URLSearchParams({ status: s, ...(warehouse ? { warehouse } : {}) }).toString()}`;
  return (
    <div className="page">
      <div className="page-head">
        <h1>الجرد</h1>
        <p>بتعدّ بدون ما تشوف الرقم اللي بالدفاتر، وشخص ثاني بيوافق. الفرق بينكتب إتلاف أو دفعة زيادة.</p>
      </div>
      {me.permissions.has('counts.count') && <NewCountSheet warehouses={warehouses.map((w) => ({ id: w.id, label: w.name }))} today={today} action={openAction} />}
      <div className="tools">
        <div className="chips tabs" role="group" aria-label="الحالة">
          {STATUSES.map((s) => <Link key={s.id} className="chipbtn" aria-pressed={status === s.id} href={href(s.id)}>{s.label}</Link>)}
        </div>
        <details className="filters" open={!!warehouse}>
          <summary>فلاتر{warehouse ? ' (1)' : ''}</summary>
          <form method="get" className="stack pt">
            <input type="hidden" name="status" value={status} />
            <div className="field"><label htmlFor="ct-wh">المخزن</label><select id="ct-wh" name="warehouse" className="select" defaultValue={warehouse}><option value="">الكل</option>{warehouses.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}</select></div>
            <div className="btn-row"><button className="btn" type="submit">طبّق</button></div>
          </form>
        </details>
      </div>
      {rows.length === 0 ? (
        <div className="empty"><h2>ما في ورقات {STATUSES.find((s) => s.id === status)?.label}</h2><p>{status === 'OPEN' ? 'ابدأ بـ«ورقة جرد جديدة».' : 'أول ما تنحسم ورقة بتظهر هون.'}</p></div>
      ) : (
        <div className="order-list" role="list" aria-label="أوراق الجرد">
          {rows.map((r) => (
            <Link key={r.id} href={`/stock/counts/${r.id}`} className="order-row" role="listitem" aria-label={`جرد ${r.number}`}>
              <ProductTile name={r.warehouseName} size="md" />
              <span className="grow"><b>{r.warehouseName}</b><small className="note"><bdi dir="ltr" className="nw">{r.number}</bdi> · {r.modeLabel} · {r.openedBy}</small></span>
              <span className="side-fig">
                <b><bdi dir="ltr" className="nw">{r.counted}/{r.lines}</bdi></b>
                <span className={`chip chip-dot ${chipOf(r.status)}`}>{r.statusLabel}</span>
              </span>
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}
