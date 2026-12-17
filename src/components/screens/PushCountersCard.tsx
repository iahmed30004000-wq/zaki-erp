'use client';

import { useActionState } from 'react';
import type { LinkState } from '@/app/(app)/links/actions';

const CHOICES = [
  { value: 'auto', label: 'تلقائي', note: 'شغّال مع المحاكي بس. مع نظام حقيقي بيضل مطفي لحد ما تختار «شغّال».' },
  { value: 'on', label: 'شغّال', note: 'كل استلام أو نقل أو إتلاف أو جرد بيتبلّغ لعدّاد نظام الطلبات.' },
  { value: 'off', label: 'مطفي', note: 'ما بينبعت شي للعدّاد. المطابقة الليلية بتبيّن الفرق.' },
];

/** What the stock counter of the order system is told: on, off, or only with the stand-in. Saved as one word. */
export function PushCountersCard({ mode, save }: { mode: string; save: (prev: LinkState, fd: FormData) => Promise<LinkState> }) {
  const [state, action, pending] = useActionState<LinkState, FormData>(save, {});
  return (
    <details className="card">
      <summary>تبليغ عدّاد نظام الطلبات بحركات المخزون</summary>
      <form action={action} style={{ display: 'grid', gap: 12, paddingTop: 10 }}>
        <div className="field">
          <label htmlFor="pc-mode">الوضع</label>
          <select id="pc-mode" name="mode" className="select" defaultValue={mode}>{CHOICES.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}</select>
        </div>
        {CHOICES.map((c) => <p key={c.value} className="note"><b>{c.label}:</b> {c.note}</p>)}
        {state.error && <p className="err" role="alert">{state.error}</p>}
        {state.ok && <p className="note" role="status">انحفظ</p>}
        <div className="btn-row"><button className="btn" type="submit" disabled={pending}>احفظ</button></div>
      </form>
    </details>
  );
}
