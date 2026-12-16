'use client';

import { useActionState } from 'react';
import type { SwitchState } from '@/app/(app)/admin/accounting/actions';
import type { AccountingSwitch } from '@/core/settings/accounting-switches';

/** One card per accounting rule: its words, the three-line example (now / if on) and its switch. */
export function AccountingSwitches({ items, values, save }: {
  items: AccountingSwitch[];
  values: Record<string, boolean | number | string>;
  save: (key: string, prev: SwitchState, fd: FormData) => Promise<SwitchState>;
}) {
  return (
    <div className="order-list" role="list" aria-label="قواعد الحساب">
      {items.map((s) => <Card key={s.key} item={s} on={values[s.key] === true} values={values} save={save} />)}
    </div>
  );
}

function Card({ item, on, values, save }: { item: AccountingSwitch; on: boolean; values: Record<string, boolean | number | string>; save: (key: string, prev: SwitchState, fd: FormData) => Promise<SwitchState> }) {
  const [state, act, busy] = useActionState<SwitchState, FormData>((p, fd) => save(item.key, p, fd), {});
  return (
    <details role="listitem" className="card" open={on}>
      <summary style={{ display: 'flex', gap: 10, alignItems: 'center', minHeight: 44 }}>
        <b className="grow">{item.title}</b>
        <span className={`chip chip-dot ${on ? 'chip-ok' : ''}`}>{on ? 'شغّالة' : 'مطفية'}</span>
      </summary>
      <div style={{ display: 'grid', gap: 12, paddingTop: 10 }}>
        <p className="note"><b>هلق:</b> {item.today}</p>
        <p className="note"><b>لو شغّلتها:</b> {item.ifOn}</p>
        <div className="order-list" role="list" aria-label="مثال بالأرقام">
          {item.example.map((e) => (
            <div key={e.label} role="listitem" className="order-row" style={{ display: 'block' }}>
              <b>{e.label}</b>
              <small className="note" style={{ display: 'block' }}>هلق: {e.today}</small>
              <small className="note" style={{ display: 'block' }}>لو شغّلتها: {e.ifOn}</small>
            </div>
          ))}
        </div>
        <form action={act} style={{ display: 'grid', gap: 10 }}>
          {item.number && (
            <div className="field"><label htmlFor={`n-${item.key}`}>{item.number.label}</label><input id={`n-${item.key}`} name="number" className="input" inputMode="decimal" dir="ltr" autoComplete="off" defaultValue={String(values[item.number.key] ?? '')} placeholder={item.number.hint} required /></div>
          )}
          <label style={{ display: 'flex', gap: 10, alignItems: 'center', minHeight: 44 }}><input type="checkbox" name="on" defaultChecked={on} style={{ width: 22, height: 22 }} /><span>شغّل هالقاعدة</span></label>
          {state.error && <p className="err" role="alert">{state.error}</p>}
          {state.ok && <p className="note" role="status">انحفظ</p>}
          <div className="btn-row"><button className="btn" type="submit" disabled={busy}>احفظ</button></div>
        </form>
      </div>
    </details>
  );
}
