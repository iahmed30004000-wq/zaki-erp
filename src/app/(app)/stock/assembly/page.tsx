import Link from 'next/link';
import { listOrders } from '@/core/assembly/view';
import { requirePermission } from '@/core/auth/guard';
import { db } from '@/core/db';
import { ProductTile } from '@/components/ui/ProductTile';
import { formatDecimalString } from '@/core/money/format';

const fig = (v: string) => formatDecimalString(v, 3).replace(/(\.\d*?)0+$/, '$1').replace(/\.$/, '');
const STATUS: Record<string, string> = { OPEN: 'قيد التجميع', DONE: 'خلص', CANCELLED: 'ملغي' };

// Clarity check. Seen first: the orders in progress — product, pieces, a state chip — and the one filled button «أمر تجميع جديد» · Behind a tap: «خلصت» (the finished ones), the filters (product, warehouse), an order's page.
export default async function AssemblyPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const me = await requirePermission('assembly.open');
  const sp = await searchParams;
  const one = (k: string) => (typeof sp[k] === 'string' ? (sp[k] as string) : '');
  const done = one('tab') === 'done';
  const f = { productId: one('product'), warehouseId: one('warehouse') };
  const [rows, products, warehouses] = await Promise.all([
    listOrders(db, { status: done ? 'DONE' : 'OPEN', productId: f.productId || undefined, warehouseId: f.warehouseId || undefined, withCost: me.permissions.has('costs.view') }),
    db.item.findMany({ where: { kind: 'PRODUCT' }, orderBy: { name: 'asc' }, select: { id: true, name: true } }),
    db.warehouse.findMany({ orderBy: { name: 'asc' }, select: { id: true, name: true } }),
  ]);
  const active = [f.productId, f.warehouseId].filter(Boolean).length;
  const tab = (t: string, label: string, on: boolean) => <Link className="chipbtn" aria-pressed={on} href={`/stock/assembly?${new URLSearchParams({ ...(t === 'done' ? { tab: 'done' } : {}), ...(f.productId ? { product: f.productId } : {}), ...(f.warehouseId ? { warehouse: f.warehouseId } : {}) }).toString()}`}>{label}</Link>;
  return (
    <div className="page">
      <div className="page-head">
        <h1>أوامر التجميع</h1>
        <p>اسحب المكوّنات، أضف الكلف، وأول ما يخلص بتطلع دفعة جاهزة بكلفتها.</p>
      </div>
      <div className="page-act">
        <Link className="btn btn-primary" href="/stock/assembly/new">أمر تجميع جديد</Link>
      </div>
      <div className="tools">
        <div className="chips tabs" role="group" aria-label="الحالة">{tab('open', 'قيد التجميع', !done)}{tab('done', 'خلصت', done)}</div>
        <details className="filters" open={active > 0}>
          <summary>فلاتر{active ? ` (${active})` : ''}</summary>
          <form method="get" className="stack pt">
            {done && <input type="hidden" name="tab" value="done" />}
            <div className="field"><label htmlFor="as-product">المنتج</label><select id="as-product" name="product" className="select" defaultValue={f.productId}><option value="">الكل</option>{products.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></div>
            <div className="field"><label htmlFor="as-wh">المخزن</label><select id="as-wh" name="warehouse" className="select" defaultValue={f.warehouseId}><option value="">الكل</option>{warehouses.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}</select></div>
            <div className="btn-row"><button className="btn" type="submit">طبّق</button></div>
          </form>
        </details>
      </div>
      {rows.length === 0 ? (
        <div className="empty"><h2>{done ? 'ما في أوامر خلصت' : 'ما في أوامر قيد التجميع'}</h2><p>{done ? 'أول ما تخلّص أمر بيظهر هون.' : 'ابدأ بـ«أمر تجميع جديد».'}</p></div>
      ) : (
        <div className="order-list" role="list" aria-label="الأوامر">
          {rows.map((r) => (
            <Link key={r.id} href={`/stock/assembly/${r.id}`} className="order-row" role="listitem" aria-label={`أمر ${r.number}`}>
              <ProductTile name={r.productName} size="md" />
              <span className="grow"><b>{r.productName}</b><small className="note"><bdi dir="ltr">{r.number}</bdi> · {r.warehouseName}</small></span>
              <span className="side-fig">
                {r.producedQty ? <b><bdi dir="ltr">{fig(r.producedQty)}</bdi></b> : r.wip ? <b><bdi dir="ltr">{fig(r.wip)}</bdi></b> : null}
                <span className={`chip chip-dot ${r.status === 'OPEN' ? 'chip-warn' : r.status === 'DONE' ? 'chip-ok' : 'chip-bad'}`}>{STATUS[r.status]}</span>
                {r.incompleteCost && <span className="chip chip-warn">كلفة ناقصة</span>}
              </span>
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}
