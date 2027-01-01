import Link from 'next/link';
import { requireAnyPermission } from '@/core/auth/guard';
import { db } from '@/core/db';
import { formatDecimalString } from '@/core/money/format';
import { ProductTile } from '@/components/ui/ProductTile';
import { listTransfers } from '@/core/transfers/view';

const fig = (v: string) => formatDecimalString(v, 3).replace(/(\.\d*?)0+$/, '$1').replace(/\.$/, '');
const chipOf = (s: string) => (s === 'SENT' || s === 'DRAFT' || s === 'AWAITING_COUNTER' ? 'chip-warn' : s === 'RECEIVED' ? 'chip-ok' : s === 'RECEIVED_WITH_DIFFERENCE' ? 'chip-bad' : '');

// Clarity check. Seen first: what is on the road now (from → to, pieces, a state chip) and the one filled button «نقل جديد» · Behind a tap: «القديمة» (وصل · وصل بفرق · ملغي), the filters (من، إلى), a transfer's «قبل / بعد», its costs and the receive-by-count sheet.
export default async function TransfersPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const me = await requireAnyPermission(['transfers.send', 'transfers.receive']);
  const sp = await searchParams;
  const one = (k: string) => (typeof sp[k] === 'string' ? (sp[k] as string) : '');
  const old = one('tab') === 'old';
  const f = { from: one('from'), to: one('to') };
  const [rows, warehouses] = await Promise.all([
    listTransfers(db, { tab: old ? 'old' : 'road', fromId: f.from || undefined, toId: f.to || undefined, canSeeSent: me.permissions.has('transfers.send') }),
    db.warehouse.findMany({ orderBy: { name: 'asc' }, select: { id: true, name: true } }),
  ]);
  const active = [f.from, f.to].filter(Boolean).length;
  const tab = (t: string, label: string, on: boolean) => <Link className="chipbtn" aria-pressed={on} href={`/stock/transfers?${new URLSearchParams({ ...(t === 'old' ? { tab: 'old' } : {}), ...(f.from ? { from: f.from } : {}), ...(f.to ? { to: f.to } : {}) }).toString()}`}>{label}</Link>;
  return (
    <div className="page">
      <div className="page-head">
        <h1>النقل بين المخازن</h1>
        <p>اللي بالطريق هلّق، وشو وصل. الكلفة بتنزل على القطع اللي بتوصل بس.</p>
      </div>
      {me.permissions.has('transfers.send') && <div className="page-act"><Link className="btn btn-primary" href="/stock/transfers/new">نقل جديد</Link></div>}
      <div className="tools">
        <div className="chips tabs" role="group" aria-label="الحالة">{tab('road', 'بالطريق', !old)}{tab('old', 'القديمة', old)}</div>
        <details className="filters" open={active > 0}>
          <summary>فلاتر{active ? ` (${active})` : ''}</summary>
          <form method="get" className="stack pt">
            {old && <input type="hidden" name="tab" value="old" />}
            <div className="field"><label htmlFor="tr-from">من</label><select id="tr-from" name="from" className="select" defaultValue={f.from}><option value="">الكل</option>{warehouses.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}</select></div>
            <div className="field"><label htmlFor="tr-to">إلى</label><select id="tr-to" name="to" className="select" defaultValue={f.to}><option value="">الكل</option>{warehouses.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}</select></div>
            <div className="btn-row"><button className="btn" type="submit">طبّق</button></div>
          </form>
        </details>
      </div>
      {rows.length === 0 ? (
        <div className="empty"><h2>{old ? 'ما في نقل قديم' : 'ما في شي بالطريق'}</h2><p>{old ? 'أول ما يوصل نقل بيظهر هون.' : 'ابدأ بـ«نقل جديد».'}</p></div>
      ) : (
        <div className="order-list" role="list" aria-label="النقل">
          {rows.map((r) => (
            <Link key={r.id} href={`/stock/transfers/${r.id}`} className="order-row" role="listitem" aria-label={`نقل ${r.number}`}>
              <ProductTile name={r.items[0] ?? r.number} size="md" />
              <span className="grow"><b>{r.fromName} ← {r.toName}</b><small className="note"><bdi dir="ltr">{r.number}</bdi> · {r.items.slice(0, 2).join('، ')}{r.items.length > 2 ? '…' : ''}</small></span>
              <span className="side-fig">
                {r.pieces && <b><bdi dir="ltr">{fig(r.pieces)}</bdi></b>}
                <span className={`chip chip-dot ${chipOf(r.status)}`}>{r.statusLabel}</span>
              </span>
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}
