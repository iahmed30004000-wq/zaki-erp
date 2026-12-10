'use client';

import { useActionState, useState } from 'react';
import { Sheet } from '@/components/ui/Sheet';
import { formatDecimalString } from '@/core/money/format';
import type { MovementRow } from '@/core/wallets/movements';
import type { MoneyState } from '@/app/(app)/money/wallets/actions';

const fig = (v: string) => formatDecimalString(v, 3).replace(/(\.\d*?)0+$/, '$1').replace(/\.$/, '');

/** One line per movement: what, how much, which day. The store, the rate, the commission and «عكس» are one tap away. */
export function MovementList({ rows, currencyCode, storeNames, countryNames, canReverse, reverse }: {
  rows: MovementRow[];
  currencyCode: string;
  storeNames: Record<string, string>;
  countryNames: Record<string, string>;
  canReverse: boolean;
  reverse: (entryId: string, prev: MoneyState, fd: FormData) => Promise<MoneyState>;
}) {
  const [undoing, setUndoing] = useState<string | null>(null);
  return (
    <div className="card" role="list" aria-label="الحركات">
      {rows.map((r) => {
        const out = r.net.startsWith('-');
        return (
          <div key={r.entryId} className="mv-row" role="listitem" data-reversed={r.reversed || undefined}>
            <div className="mv-main">
              <span className="grow"><b>{r.label}</b>{r.number ? <> <bdi dir="ltr">{r.number}</bdi></> : null}<br /><small className="note">{r.day}{r.memo ? ` · ${r.memo}` : ''}</small></span>
              <b className={out ? 'mv-neg' : 'mv-pos'}><bdi dir="ltr">{fig(r.net)}</bdi></b>
            </div>
            {r.reversed && <span className="chip chip-warn">معكوسة</span>}
            <details>
              <summary>تفاصيل</summary>
              <div style={{ display: 'grid', gap: 6, paddingTop: 8 }}>
                <p className="note">الرصيد بعدها: <bdi dir="ltr">{fig(r.balanceAfter)} {currencyCode}</bdi></p>
                {r.storeId && <p className="note">المتجر: {storeNames[r.storeId] ?? '—'}</p>}
                {r.countryId && <p className="note">البلد: {countryNames[r.countryId] ?? '—'}</p>}
                <p className="note">سعر الصرف المثبّت: <bdi dir="ltr">{r.rate}</bdi></p>
                {r.commission !== '0.000' && <p className="note">منها عمولة: <bdi dir="ltr">{fig(r.commission)}</bdi></p>}
                {canReverse && r.reversible && <div className="btn-row"><button type="button" className="btn" onClick={() => setUndoing(r.entryId)}>عكس</button></div>}
              </div>
            </details>
          </div>
        );
      })}
      {undoing && <ReverseSheet entryId={undoing} reverse={reverse} onClose={() => setUndoing(null)} />}
    </div>
  );
}

function ReverseSheet({ entryId, reverse, onClose }: { entryId: string; reverse: (entryId: string, prev: MoneyState, fd: FormData) => Promise<MoneyState>; onClose: () => void }) {
  const [state, act, pending] = useActionState<MoneyState, FormData>(async (p, fd) => {
    const r = await reverse(entryId, p, fd);
    if (r.ok) onClose();
    return r;
  }, {});
  return (
    <Sheet title="عكس الحركة" onClose={onClose}>
      <form action={act} style={{ display: 'grid', gap: 14 }}>
        <p className="note">بتضل الحركة الأصلية ظاهرة ومشطوبة، وبتنكتب حركة عكسية ورا سبب. ما في حذف.</p>
        <div className="field"><label htmlFor="rv-reason">ليش؟</label><input id="rv-reason" name="reason" className="input" required autoComplete="off" /></div>
        {state.error && <p className="err" role="alert">{state.error}</p>}
        <button className="btn btn-primary" type="submit" disabled={pending}>{pending ? 'لحظة…' : 'اعكسها'}</button>
      </form>
    </Sheet>
  );
}
