'use client';

import { useActionState, useState } from 'react';
import { EmptyState } from '@/components/ui/DataTable';
import { Sheet } from '@/components/ui/Sheet';
import { amountInFrom, rateFrom } from '@/lib/transfer-math';
import { formatDecimalString } from '@/core/money/format';
import type { TransferRow } from '@/core/wallets/transfers';
import type { MoneyState } from '@/app/(app)/money/wallets/actions';

export interface WalletChoice { id: string; label: string; currencyCode: string }
type FormAction = (prev: MoneyState, fd: FormData) => Promise<MoneyState>;
const fig = (v: string) => formatDecimalString(v, 3).replace(/(\.\d*?)0+$/, '$1').replace(/\.$/, '');

/** The transfers: one line each (number, from → to, the amounts), «تحويل جديد», and «عكس» with a reason. */
export function TransfersScreen({ rows, wallets, today, filters, canMake, create, reverse }: {
  rows: TransferRow[];
  wallets: WalletChoice[];
  today: string;
  filters: { walletId: string; from: string; to: string };
  canMake: boolean;
  create: FormAction;
  reverse: (transferId: string, prev: MoneyState, fd: FormData) => Promise<MoneyState>;
}) {
  const [sheet, setSheet] = useState<'new' | 'filters' | null>(null);
  const [undoing, setUndoing] = useState<string | null>(null);
  const active = Object.values(filters).filter(Boolean).length;
  return (
    <>
      <div className="btn-row">
        {canMake && <button type="button" className="btn btn-primary" onClick={() => setSheet('new')}>تحويل جديد</button>}
        <button type="button" className="btn" onClick={() => setSheet('filters')}>فلاتر ({active})</button>
      </div>
      {rows.length === 0 ? (
        <EmptyState title="ما في تحويلات" sentence="أول تحويل بين محفظتين بيتسجّل من «تحويل جديد»." />
      ) : (
        <div className="card" role="list" aria-label="التحويلات">
          {rows.map((r) => (
            <div key={r.id} className="mv-row" role="listitem" data-reversed={r.reversed || undefined}>
              <div className="mv-main">
                <span className="grow"><b><bdi dir="ltr">{r.number}</bdi></b> · {r.from.name} ← {r.to.name}<br /><small className="note">{r.day}</small></span>
                <b><bdi dir="ltr">{fig(r.amountOut)} {r.from.currencyCode}</bdi></b>
              </div>
              {r.reversed && <span className="chip chip-warn">معكوس</span>}
              {r.ratePending && !r.reversed && <span className="chip chip-warn">⚠️ بينتظر سعر الصرف</span>}
              <details>
                <summary>تفاصيل</summary>
                <div style={{ display: 'grid', gap: 6, paddingTop: 8 }}>
                  <p className="note">وصل: <bdi dir="ltr">{fig(r.amountIn)} {r.to.currencyCode}</bdi></p>
                  <p className="note">السعر: <bdi dir="ltr">{r.rate}</bdi></p>
                  {r.ratePending && !r.reversed && <p className="note">⚠️ ما في سعر صرف لإحدى العملتين: المبلغ انحفظ بعملة كل محفظة، وفرق الصرف بيتكتب لما يتكتب السعر. 🔧 اكتب سعر الصرف من «أسعار الصرف».</p>}
                  {r.commission !== '0.000' && <p className="note">عمولة: <bdi dir="ltr">{fig(r.commission)} {r.from.currencyCode}</bdi></p>}
                  {r.note && <p className="note">{r.note}</p>}
                  {canMake && !r.reversed && <div className="btn-row"><button type="button" className="btn" onClick={() => setUndoing(r.id)}>عكس</button></div>}
                </div>
              </details>
            </div>
          ))}
        </div>
      )}
      {sheet === 'new' && <NewTransfer wallets={wallets} today={today} action={create} onClose={() => setSheet(null)} />}
      {sheet === 'filters' && (
        <Sheet title="فلاتر التحويلات" onClose={() => setSheet(null)}>
          <form method="get" style={{ display: 'grid', gap: 14 }}>
            <div className="field">
              <label htmlFor="tf-wallet">المحفظة</label>
              <select id="tf-wallet" name="wallet" className="select" defaultValue={filters.walletId}>
                <option value="">كل المحافظ</option>
                {wallets.map((w) => <option key={w.id} value={w.id}>{w.label}</option>)}
              </select>
            </div>
            <div className="field"><label htmlFor="tf-from">من يوم</label><input id="tf-from" name="from" type="date" className="input" defaultValue={filters.from} /></div>
            <div className="field"><label htmlFor="tf-to">لحد يوم</label><input id="tf-to" name="to" type="date" className="input" defaultValue={filters.to} /></div>
            <div className="btn-row"><button type="submit" className="btn">طبّق</button><a className="btn btn-ghost" href="?">امسح الفلاتر</a></div>
          </form>
        </Sheet>
      )}
      {undoing && <ReverseSheet id={undoing} reverse={reverse} onClose={() => setUndoing(null)} />}
    </>
  );
}

function NewTransfer({ wallets, today, action, onClose }: { wallets: WalletChoice[]; today: string; action: FormAction; onClose: () => void }) {
  const [state, act, pending] = useActionState<MoneyState, FormData>(async (p, fd) => {
    const r = await action(p, fd);
    if (r.ok) onClose();
    return r;
  }, {});
  const [from, setFrom] = useState(wallets[0]?.id ?? '');
  const [to, setTo] = useState(wallets[1]?.id ?? '');
  const [out, setOut] = useState('');
  const [rate, setRate] = useState('');
  const [inn, setInn] = useState('');
  const a = wallets.find((w) => w.id === from);
  const b = wallets.find((w) => w.id === to);
  const same = !!a && !!b && a.currencyCode === b.currencyCode;
  // Only one of the two is typed; the other is worked out from it and shown.
  const shownIn = rate.trim() ? amountInFrom(out, rate) : inn;
  const shownRate = inn.trim() ? rateFrom(out, inn) : rate;
  return (
    <Sheet title="تحويل جديد" onClose={onClose}>
      <form action={act} style={{ display: 'grid', gap: 14 }}>
        <div className="field">
          <label htmlFor="nt-from">من</label>
          <select id="nt-from" name="fromWalletId" className="select" value={from} onChange={(e) => setFrom(e.target.value)} required>
            {wallets.map((w) => <option key={w.id} value={w.id}>{w.label} ({w.currencyCode})</option>)}
          </select>
        </div>
        <div className="field">
          <label htmlFor="nt-to">إلى</label>
          <select id="nt-to" name="toWalletId" className="select" value={to} onChange={(e) => setTo(e.target.value)} required>
            {wallets.map((w) => <option key={w.id} value={w.id}>{w.label} ({w.currencyCode})</option>)}
          </select>
        </div>
        <div className="field">
          <label htmlFor="nt-out">المبلغ الطالع {a ? <>(<bdi dir="ltr">{a.currencyCode}</bdi>)</> : null}</label>
          <input id="nt-out" name="amountOut" className="input" inputMode="decimal" dir="ltr" required autoComplete="off" value={out} onChange={(e) => setOut(e.target.value)} />
        </div>
        {same ? (
          <p className="note">المحفظتين بنفس العملة: بيوصل نفس المبلغ. إذا في أجرة سجّلها كعمولة.</p>
        ) : (
          <>
            <p className="note">اكتب السعر أو المبلغ الواصل، مو الاثنين. التاني بينحسب لحاله.</p>
            <div className="field">
              <label htmlFor="nt-rate">السعر</label>
              <input id="nt-rate" name="rate" className="input" inputMode="decimal" dir="ltr" autoComplete="off" value={inn.trim() ? (shownRate ?? '') : rate} disabled={!!inn.trim()} onChange={(e) => setRate(e.target.value)} />
            </div>
            <div className="field">
              <label htmlFor="nt-in">المبلغ الواصل {b ? <>(<bdi dir="ltr">{b.currencyCode}</bdi>)</> : null}</label>
              <input id="nt-in" name="amountIn" className="input" inputMode="decimal" dir="ltr" autoComplete="off" value={rate.trim() ? (shownIn ?? '') : inn} disabled={!!rate.trim()} onChange={(e) => setInn(e.target.value)} />
            </div>
            {(rate.trim() || inn.trim()) && <button type="button" className="btn btn-ghost" onClick={() => { setRate(''); setInn(''); }}>امسح وابدأ من جديد</button>}
          </>
        )}
        <div className="field"><label htmlFor="nt-day">اليوم</label><input id="nt-day" name="day" type="date" className="input" defaultValue={today} max={today} required /></div>
        <details>
          <summary>عمولة وملاحظة</summary>
          <div style={{ display: 'grid', gap: 14, marginTop: 12 }}>
            <div className="field"><label htmlFor="nt-comm">عمولة من المحفظة الطالعة (اختياري)</label><input id="nt-comm" name="commission" className="input" inputMode="decimal" dir="ltr" autoComplete="off" /></div>
            <div className="field"><label htmlFor="nt-note">ملاحظة</label><input id="nt-note" name="note" className="input" autoComplete="off" /></div>
          </div>
        </details>
        {state.error && <p className="err" role="alert">{state.error}</p>}
        <button className="btn btn-primary" type="submit" disabled={pending || wallets.length < 2}>{pending ? 'لحظة…' : 'حوّل'}</button>
      </form>
    </Sheet>
  );
}

function ReverseSheet({ id, reverse, onClose }: { id: string; reverse: (transferId: string, prev: MoneyState, fd: FormData) => Promise<MoneyState>; onClose: () => void }) {
  const [state, act, pending] = useActionState<MoneyState, FormData>(async (p, fd) => {
    const r = await reverse(id, p, fd);
    if (r.ok) onClose();
    return r;
  }, {});
  return (
    <Sheet title="عكس التحويل" onClose={onClose}>
      <form action={act} style={{ display: 'grid', gap: 14 }}>
        <p className="note">بينعكس الطرفين والعمولة مرة وحدة. بيضل التحويل ظاهر ومعلّم «معكوس».</p>
        <div className="field"><label htmlFor="rt-reason">ليش؟</label><input id="rt-reason" name="reason" className="input" required autoComplete="off" /></div>
        {state.error && <p className="err" role="alert">{state.error}</p>}
        <button className="btn btn-primary" type="submit" disabled={pending}>{pending ? 'لحظة…' : 'اعكسه'}</button>
      </form>
    </Sheet>
  );
}
