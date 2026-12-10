'use client';

import { useActionState, useState, useTransition } from 'react';
import { EmptyState } from '@/components/ui/DataTable';
import { difference } from '@/lib/transfer-math';
import { formatDecimalString } from '@/core/money/format';
import type { MoneyState } from '@/app/(app)/money/wallets/actions';

export interface ClosingView {
  walletId: string;
  walletName: string;
  currencyCode: string;
  book: string;
  closing: null | { id: string; counted: string; difference: string; explanation: string | null; recordedById: string; approvedById: string | null };
}

const fig = (v: string) => formatDecimalString(v, 3).replace(/(\.\d*?)0+$/, '$1').replace(/\.$/, '');

/** Today's wallets, each with one field «المعدود». The book figure and the difference show after typing; the words only when they differ. */
export function ClosingScreen({ rows, day, me, canRecord, canApprove, record, approve }: {
  rows: ClosingView[];
  day: string;
  me: string;
  canRecord: boolean;
  canApprove: boolean;
  record: (walletId: string, day: string, prev: MoneyState, fd: FormData) => Promise<MoneyState>;
  approve: (closingId: string) => Promise<MoneyState>;
}) {
  if (rows.length === 0) return <EmptyState title="ما في محافظ" sentence="أضف محفظة من «المحافظ» وبعدها بتقفلها كل يوم." />;
  return (
    <div className="card">
      {rows.map((r) => (r.closing ? <Done key={r.walletId} r={r} me={me} canApprove={canApprove} approve={approve} /> : <Open key={r.walletId} r={r} day={day} canRecord={canRecord} record={record} />))}
    </div>
  );
}

function Open({ r, day, canRecord, record }: { r: ClosingView; day: string; canRecord: boolean; record: (walletId: string, day: string, prev: MoneyState, fd: FormData) => Promise<MoneyState> }) {
  const [state, act, pending] = useActionState<MoneyState, FormData>(record.bind(null, r.walletId, day), {});
  const [counted, setCounted] = useState('');
  const diff = counted.trim() ? difference(counted, r.book) : null;
  const differs = diff !== null && !/^-?0\.000$/.test(diff);
  return (
    <form action={act} className="mv-row" style={{ gap: 10 }}>
      <div className="mv-main"><b className="grow">{r.walletName}</b><small className="note"><bdi dir="ltr">{r.currencyCode}</bdi></small></div>
      <div className="field">
        <label htmlFor={`cl-${r.walletId}`}>المعدود</label>
        <input id={`cl-${r.walletId}`} name="counted" className="input" inputMode="decimal" dir="ltr" autoComplete="off" disabled={!canRecord} value={counted} onChange={(e) => setCounted(e.target.value)} required />
      </div>
      {diff !== null && (
        <p className="note">بالدفاتر <bdi dir="ltr">{fig(r.book)}</bdi> · الفرق <b className={differs ? 'mv-neg' : 'mv-pos'}><bdi dir="ltr">{fig(diff)}</bdi></b></p>
      )}
      {differs && (
        <div className="field"><label htmlFor={`cx-${r.walletId}`}>ليش في فرق؟</label><input id={`cx-${r.walletId}`} name="explanation" className="input" autoComplete="off" required /></div>
      )}
      {state.error && <p className="err" role="alert">{state.error}</p>}
      {canRecord && <div className="btn-row"><button type="submit" className="btn" disabled={pending || !counted.trim()}>{pending ? 'لحظة…' : 'سجّل الإقفال'}</button></div>}
    </form>
  );
}

function Done({ r, me, canApprove, approve }: { r: ClosingView; me: string; canApprove: boolean; approve: (closingId: string) => Promise<MoneyState> }) {
  const c = r.closing!;
  const [pending, start] = useTransition();
  const [error, setError] = useState('');
  const mine = c.recordedById === me;
  const differs = !/^-?0\.000$/.test(c.difference);
  return (
    <div className="mv-row">
      <div className="mv-main"><b className="grow">{r.walletName}</b>{c.approvedById ? <span className="chip chip-ok">معتمد</span> : <span className="chip chip-warn">بانتظار الموافقة</span>}</div>
      <p className="note">معدود <bdi dir="ltr">{fig(c.counted)}</bdi> <bdi dir="ltr">{r.currencyCode}</bdi>{differs ? <> · الفرق <b className="mv-neg"><bdi dir="ltr">{fig(c.difference)}</bdi></b></> : ' · مطابق'}</p>
      {c.explanation && <p className="note">{c.explanation}</p>}
      {!c.approvedById && (
        mine ? <p className="note">بانتظار شخص تاني يوافق.</p> : canApprove && (
          <div className="btn-row"><button type="button" className="btn" disabled={pending} onClick={() => start(async () => { const x = await approve(c.id); setError(x.error ?? ''); })}>وافق</button></div>
        )
      )}
      {error && <p className="err" role="alert">{error}</p>}
    </div>
  );
}
