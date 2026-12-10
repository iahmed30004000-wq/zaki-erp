'use client';

import { useActionState, useState } from 'react';
import { Sheet } from '@/components/ui/Sheet';
import type { AdDay, AdRow, TopUpRow } from '@/core/ads/view';
import { formatDecimalString } from '@/core/money/format';
import type { AdsState } from '@/app/(app)/money/ads/actions';

const fig = (v: string) => formatDecimalString(v, 3).replace(/(\.\d*?)0+$/, '$1').replace(/\.$/, '');
const ltr = (s: string) => <bdi dir="ltr" className="nw">{s}</bdi>;
type Choice = { id: string; label: string; currencyCode?: string };
type Act = (prev: AdsState, fd: FormData) => Promise<AdsState>;
type ActId = (id: string, prev: AdsState, fd: FormData) => Promise<AdsState>;

/** The ads: days waiting for a decision (approve all, approve the ticked, reject with a reason), top-ups of the ad accounts, and what was approved. */
export function AdsScreen(p: {
  tab: 'pending' | 'topups' | 'approved';
  days: AdDay[];
  approved: AdDay[];
  topups: TopUpRow[];
  today: string;
  canApprove: boolean;
  canTopUp: boolean;
  adWallets: Choice[];
  realWallets: Choice[];
  items: Choice[];
  stores: Choice[];
  actions: { topUp: Act; approve: Act; reject: ActId; linkCampaign: ActId; linkAccount: ActId; manual: Act };
}) {
  const [sheet, setSheet] = useState<{ kind: 'topup' | 'manual' } | { kind: 'reject'; row: AdRow } | { kind: 'product'; row: AdRow } | { kind: 'account'; row: AdRow } | null>(null);
  const close = () => setSheet(null);
  return (
    <>
      {p.tab === 'pending' && <Pending {...p} open={setSheet} />}
      {p.tab === 'topups' && (
        <>
          {p.canTopUp && <div className="btn-row"><button type="button" className="btn" onClick={() => setSheet({ kind: 'topup' })}>شحن جديد</button></div>}
          {p.topups.length === 0 ? (
            <div className="empty"><h2>ما في شحن لسا</h2><p>أول ما تشحن حساب إعلانات بيظهر هون مع عمولته.</p></div>
          ) : (
            <div className="order-list" role="list" aria-label="الشحن">
              {p.topups.map((t) => (
                <div key={t.id} role="listitem" className="order-row">
                  <span className="grow"><b>{t.from} ← {t.to}</b><small className="note">{ltr(t.number)} · {ltr(t.day)}{t.commission !== '0.000' ? <> · عمولة {ltr(fig(t.commission))}</> : null}</small></span>
                  <span className="side-fig"><b>{ltr(fig(t.amount))}</b><small className="note">{ltr(t.currency)}</small></span>
                </div>
              ))}
            </div>
          )}
        </>
      )}
      {p.tab === 'approved' && (p.approved.length === 0 ? (
        <div className="empty"><h2>ما في معتمد لسا</h2><p>الأيام اللي بتوافق عليها بتظهر هون.</p></div>
      ) : (
        p.approved.map((d) => (
          <section key={d.day} className="card" aria-label={d.day}>
            <div className="rowitem"><b className="grow">{ltr(d.day)}</b><span>{d.totals.map((t) => <span key={t.currency}>{ltr(fig(t.amount))} {ltr(t.currency)} </span>)}</span></div>
            {d.rows.map((r) => (
              <div key={r.id} className="rowitem"><span className="grow"><b>{r.item ?? '—'}</b><small className="note">{r.store} · {ltr(r.campaign)}{r.wallet ? <> · {r.wallet}</> : null}</small></span><b>{ltr(fig(r.amount))}</b></div>
            ))}
          </section>
        ))
      ))}
      {sheet?.kind === 'topup' && <TopUpSheet today={p.today} real={p.realWallets} ads={p.adWallets} action={p.actions.topUp} onClose={close} />}
      {sheet?.kind === 'manual' && <ManualSheet today={p.today} ads={p.adWallets} items={p.items} stores={p.stores} action={p.actions.manual} onClose={close} />}
      {sheet?.kind === 'reject' && <RejectSheet row={sheet.row} action={p.actions.reject} onClose={close} />}
      {sheet?.kind === 'product' && <ProductSheet row={sheet.row} items={p.items} action={p.actions.linkCampaign} onClose={close} />}
      {sheet?.kind === 'account' && <AccountSheet row={sheet.row} ads={p.adWallets} action={p.actions.linkAccount} onClose={close} />}
    </>
  );
}

function Pending(p: { days: AdDay[]; canApprove: boolean; actions: { approve: Act }; open: (s: { kind: 'manual' } | { kind: 'reject'; row: AdRow } | { kind: 'product'; row: AdRow } | { kind: 'account'; row: AdRow }) => void }) {
  const [state, act, busy] = useActionState<AdsState, FormData>(p.actions.approve, {});
  const all = p.days.flatMap((d) => d.rows);
  if (all.length === 0) {
    return (
      <>
        {p.canApprove && <div className="btn-row"><button type="button" className="btn" onClick={() => p.open({ kind: 'manual' })}>صرف بإيدي</button></div>}
        <div className="empty"><h2>ما في صرف بانتظارك</h2><p>صرف كل يوم بيجي من نظام الطلبات الصبح، وبيستنى موافقتك هون.</p></div>
      </>
    );
  }
  return (
    <form action={act} style={{ display: 'grid', gap: 12 }}>
      {all.map((r) => <input key={r.id} type="hidden" name="all" value={r.id} />)}
      {p.canApprove && (
        <div className="btn-row">
          <button className="btn btn-primary" type="submit" name="intent" value="all" disabled={busy}>{busy ? 'لحظة…' : 'اعتمد الكل'}</button>
          <button className="btn" type="submit" name="intent" value="pick" disabled={busy}>اعتمد المحدد</button>
          <button type="button" className="btn btn-ghost" onClick={() => p.open({ kind: 'manual' })}>صرف بإيدي</button>
        </div>
      )}
      {state.error && <p className="err" role="alert">{state.error}</p>}
      {state.said && <p className="note" role="status">{state.said}</p>}
      {p.days.map((d) => (
        <section key={d.day} className="card" aria-label={d.day}>
          <div className="rowitem"><b className="grow">{ltr(d.day)}</b><span>{d.totals.map((t) => <span key={t.currency}>{ltr(fig(t.amount))} {ltr(t.currency)} </span>)}</span></div>
          {d.rows.map((r) => (
            <div key={r.id} className="rowitem" style={{ alignItems: 'flex-start', gap: 10 }}>
              {p.canApprove && <input type="checkbox" name="pick" value={r.id} disabled={!!r.issue} aria-label={`اختار ${r.campaign}`} style={{ width: 24, height: 24, marginTop: 8 }} />}
              <span className="grow">
                <b>{r.item ?? <span className="chip chip-dot chip-warn">بدّها ربط بمنتج</span>}</b>
                <small className="note">{r.store} · {ltr(r.campaign)}{r.wallet ? <> · {r.wallet}</> : null}{r.source === 'OMS_MANUAL' || r.source === 'MANUAL' ? ' · بإيدك' : ''}</small>
                {r.issue && r.needs === null && <small className="err">{r.issue}</small>}
                {p.canApprove && (
                  <span className="btn-row" style={{ marginTop: 6 }}>
                    {r.needs === 'PRODUCT' && <button type="button" className="btn" onClick={() => p.open({ kind: 'product', row: r })}>اربط بمنتج</button>}
                    {r.needs === 'ACCOUNT' && <button type="button" className="btn" onClick={() => p.open({ kind: 'account', row: r })}>اربط بحساب</button>}
                    <button type="button" className="btn btn-ghost" onClick={() => p.open({ kind: 'reject', row: r })}>ارفض</button>
                  </span>
                )}
              </span>
              <span className="side-fig"><b>{ltr(fig(r.amount))}</b><small className="note">{ltr(r.currency)}</small></span>
            </div>
          ))}
        </section>
      ))}
    </form>
  );
}

function Select({ id, name, label, options, value, onChange }: { id: string; name: string; label: string; options: Choice[]; value?: string; onChange?: (v: string) => void }) {
  return (
    <div className="field"><label htmlFor={id}>{label}</label>
      <select id={id} name={name} className="select" required {...(value !== undefined ? { value, onChange: (e) => onChange?.(e.target.value) } : {})}>
        <option value="">اختار…</option>
        {options.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
      </select>
    </div>
  );
}

function TopUpSheet({ today, real, ads, action, onClose }: { today: string; real: Choice[]; ads: Choice[]; action: Act; onClose: () => void }) {
  const [state, act, busy] = useActionState<AdsState, FormData>(async (prev, fd) => { const r = await action(prev, fd); if (r.ok) onClose(); return r; }, {});
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const differ = !!from && !!to && real.find((w) => w.id === from)?.currencyCode !== ads.find((w) => w.id === to)?.currencyCode;
  return (
    <Sheet title="شحن حساب إعلانات" onClose={onClose}>
      <form action={act} style={{ display: 'grid', gap: 14 }}>
        <Select id="tp-from" name="fromWalletId" label="من أي محفظة؟" options={real} value={from} onChange={setFrom} />
        <Select id="tp-to" name="adWalletId" label="لأي حساب إعلانات؟" options={ads} value={to} onChange={setTo} />
        <div className="field"><label htmlFor="tp-a">كم طلع من المحفظة؟</label><input id="tp-a" name="amount" className="input" inputMode="decimal" dir="ltr" autoComplete="off" required /></div>
        {differ && <div className="field"><label htmlFor="tp-in">كم وصل للحساب؟</label><input id="tp-in" name="amountIn" className="input" inputMode="decimal" dir="ltr" autoComplete="off" required /></div>}
        <div className="field"><label htmlFor="tp-c">العمولة (إن في)</label><input id="tp-c" name="commission" className="input" inputMode="decimal" dir="ltr" autoComplete="off" /></div>
        <div className="field"><label htmlFor="tp-d">بأي يوم؟</label><input id="tp-d" name="day" type="date" className="input" defaultValue={today} dir="ltr" required /></div>
        {state.error && <p className="err" role="alert">{state.error}</p>}
        <button className="btn btn-primary" type="submit" disabled={busy}>{busy ? 'لحظة…' : 'اشحن'}</button>
      </form>
    </Sheet>
  );
}

function ManualSheet({ today, ads, items, stores, action, onClose }: { today: string; ads: Choice[]; items: Choice[]; stores: Choice[]; action: Act; onClose: () => void }) {
  const [state, act, busy] = useActionState<AdsState, FormData>(async (prev, fd) => { const r = await action(prev, fd); if (r.ok) onClose(); return r; }, {});
  return (
    <Sheet title="صرف بإيدي" onClose={onClose}>
      <form action={act} style={{ display: 'grid', gap: 14 }}>
        <p className="note">بينكتب بانتظار الاعتماد مثل أي يوم، ما بيدخل بأي رقم قبل موافقتك.</p>
        <div className="field"><label htmlFor="ms-d">أي يوم؟</label><input id="ms-d" name="day" type="date" className="input" defaultValue={today} dir="ltr" required /></div>
        <Select id="ms-s" name="storeId" label="لأي متجر؟" options={stores} />
        <Select id="ms-i" name="itemId" label="لأي منتج؟" options={items} />
        <Select id="ms-w" name="adWalletId" label="من أي حساب إعلانات؟" options={ads} />
        <div className="field"><label htmlFor="ms-a">كم صرفت؟</label><input id="ms-a" name="amount" className="input" inputMode="decimal" dir="ltr" autoComplete="off" required /></div>
        <div className="field"><label htmlFor="ms-n">ملاحظة</label><input id="ms-n" name="note" className="input" autoComplete="off" /></div>
        {state.error && <p className="err" role="alert">{state.error}</p>}
        <button className="btn btn-primary" type="submit" disabled={busy}>{busy ? 'لحظة…' : 'سجّل'}</button>
      </form>
    </Sheet>
  );
}

function RejectSheet({ row, action, onClose }: { row: AdRow; action: ActId; onClose: () => void }) {
  const [state, act, busy] = useActionState<AdsState, FormData>(async (prev, fd) => { const r = await action(row.id, prev, fd); if (r.ok) onClose(); return r; }, {});
  return (
    <Sheet title="ارفض هالصرف" onClose={onClose}>
      <form action={act} style={{ display: 'grid', gap: 14 }}>
        <p className="note">{row.item ?? row.campaign} — {ltr(fig(row.amount))} {ltr(row.currency)}. بيضل مكتوب بالقائمة ومعلّم مرفوض، وما بيدخل بأي رقم.</p>
        <div className="field"><label htmlFor="rj-r">ليش؟</label><input id="rj-r" name="reason" className="input" autoComplete="off" required /></div>
        {state.error && <p className="err" role="alert">{state.error}</p>}
        <button className="btn btn-primary" type="submit" disabled={busy}>{busy ? 'لحظة…' : 'ارفض'}</button>
      </form>
    </Sheet>
  );
}

function ProductSheet({ row, items, action, onClose }: { row: AdRow; items: Choice[]; action: ActId; onClose: () => void }) {
  const [state, act, busy] = useActionState<AdsState, FormData>(async (prev, fd) => { const r = await action(row.campaignRef, prev, fd); if (r.ok) onClose(); return r; }, {});
  return (
    <Sheet title="الحملة بتبيع أي منتج؟" onClose={onClose}>
      <form action={act} style={{ display: 'grid', gap: 14 }}>
        <p className="note">حملة {ltr(row.campaign)}. اللي بتختاره بنتذكره للأيام الجاية.</p>
        <Select id="pr-i" name="itemId" label="المنتج" options={items} />
        {state.error && <p className="err" role="alert">{state.error}</p>}
        <button className="btn btn-primary" type="submit" disabled={busy}>{busy ? 'لحظة…' : 'اربط'}</button>
      </form>
    </Sheet>
  );
}

function AccountSheet({ row, ads, action, onClose }: { row: AdRow; ads: Choice[]; action: ActId; onClose: () => void }) {
  const [state, act, busy] = useActionState<AdsState, FormData>(async (prev, fd) => { const r = await action(row.adAccountRef ?? '', prev, fd); if (r.ok) onClose(); return r; }, {});
  return (
    <Sheet title="هاد الحساب أي محفظة؟" onClose={onClose}>
      <form action={act} style={{ display: 'grid', gap: 14 }}>
        <p className="note">حساب الإعلانات {row.adAccountRef ? ltr(row.adAccountRef) : null} بنظام الطلبات. اللي بتختاره بنتذكره.</p>
        <Select id="ac-w" name="walletId" label="محفظة الحساب" options={ads} />
        {state.error && <p className="err" role="alert">{state.error}</p>}
        <button className="btn btn-primary" type="submit" disabled={busy}>{busy ? 'لحظة…' : 'اربط'}</button>
      </form>
    </Sheet>
  );
}
