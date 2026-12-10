'use client';

import { useActionState } from 'react';
import type { ReconState } from '@/app/(app)/stock/reconcile/actions';
import type { reconView } from '@/core/stock/reconcile';

type View = Awaited<ReturnType<typeof reconView>>;
const ltr = (s: string) => <bdi dir="ltr" className="nw">{s}</bdi>;
const fig = (v: string) => v.replace(/(\.\d*?)0+$/, '$1').replace(/\.$/, '');
const when = (iso: string) => `${iso.slice(0, 10)} ${iso.slice(11, 16)}`;

/** The answer first: matched, or how many differ. Differences are rows with a written way out; what still waits (documents, lots, messages) is listed under them. */
export function ReconcileScreen({ view, check, close }: {
  view: View;
  check: (prev: ReconState, fd: FormData) => Promise<ReconState>;
  close: (id: string, prev: ReconState, fd: FormData) => Promise<ReconState>;
}) {
  const [state, act, busy] = useActionState<ReconState, FormData>(check, {});
  const run = view.run;
  const clean = !!run && (run.status === 'CLEAN' || (run.status !== 'FAILED' && view.rows.length + view.more === 0));
  const failed = !!run && run.status === 'FAILED';
  return (
    <>
      <section className="card hero" aria-label="الحالة">
        <span className="note">{run ? `آخر فحص ${when(run.at)}` : 'لسا ما انفحص'}</span>
        <b className="hero-fig">{!run ? '—' : failed ? 'ما ردّ العدّاد' : clean ? 'كل شي مطابق' : `${view.rows.length + view.more} فرق`}</b>
        {run && !failed && <small className="note">فحصنا {ltr(String(run.checked))} صف</small>}
        <form action={act} className="btn-row">
          <button className="btn btn-primary" type="submit" disabled={busy}>{busy ? 'عم نفحص…' : 'افحص هلق'}</button>
        </form>
        {state.error && <p className="err" role="alert">{state.error}</p>}
        {state.said && <p className="note" role="status">{state.said}</p>}
      </section>

      {view.rows.length > 0 && (
        <div className="order-list" role="list" aria-label="الفروقات">
          {view.rows.map((r) => <DiffRow key={r.id} row={r} close={close} />)}
          {view.more > 0 && <p className="note">وفي {ltr(String(view.more))} غيرهم — سكّر هدول وبيطلعوا.</p>}
        </div>
      )}

      {(view.waiting > 0 || view.pendingLots > 0 || view.waits.length > 0) && (
        <details className="card">
          <summary>شو لسا مستني</summary>
          <div style={{ display: 'grid', gap: 10, paddingTop: 10 }}>
            {view.waiting > 0 && <p className="note"><b>{ltr(String(view.waiting))}</b> رسالة مستنية تنبعت للعدّاد — لحد ما توصل، صفوفها ما بتنحسب فرق.</p>}
            {view.pendingLots > 0 && <p className="note"><b>{ltr(String(view.pendingLots))}</b> قطعة انشحنت قبل ما تنسجّل دفعتها — «بانتظار دفعة». أول استلام للصنف بيعبّيها.</p>}
            {view.waits.map((w) => (
              <p key={w.id} className="note"><span className={`chip chip-dot ${w.status === 'REFUSED' ? 'chip-bad' : 'chip-warn'}`}>{w.status === 'REFUSED' ? 'انرفض' : 'بانتظار العدّاد'}</span> {w.number ? ltr(w.number) : null} {w.message}</p>
            ))}
          </div>
        </details>
      )}
      {view.rows.length === 0 && run && !failed && (
        <div className="empty"><h2>ما في فرق</h2><p>اللي عندنا هو نفسه اللي عند العدّاد.</p></div>
      )}
    </>
  );
}

function DiffRow({ row, close }: { row: View['rows'][number]; close: (id: string, prev: ReconState, fd: FormData) => Promise<ReconState> }) {
  const [state, act, busy] = useActionState<ReconState, FormData>((p, fd) => close(row.id, p, fd), {});
  return (
    <details role="listitem" className="order-row" style={{ display: 'block' }}>
      <summary style={{ display: 'flex', gap: 10, alignItems: 'center', minHeight: 44 }}>
        <span className="grow"><b>{row.item}</b><small className="note">{row.warehouse} · {row.field}</small></span>
        <span className="side-fig"><b>{ltr(fig(row.erp))} ↔ {ltr(fig(row.oms))}</b><small className="note">عندنا ↔ عند المتجر</small></span>
      </summary>
      <form action={act} style={{ display: 'grid', gap: 10, paddingTop: 10 }}>
        <div className="field"><label htmlFor={`rc-${row.id}`}>ليش الفرق مقبول؟</label><input id={`rc-${row.id}`} name="note" className="input" autoComplete="off" /></div>
        {state.error && <p className="err" role="alert">{state.error}</p>}
        <div className="btn-row"><button className="btn" type="submit" disabled={busy}>سكّر الفرق</button></div>
      </form>
    </details>
  );
}
