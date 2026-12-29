'use client';

import Link from 'next/link';
import { useActionState } from 'react';
import type { CountryReadiness } from '@/core/links/readiness';
import type { DaysState } from '@/app/(app)/links/status/actions';

/**
 * «جاهزية الربط»: a card per country, a line per condition with ✓ or ✗, one sentence, and the screen that fixes it.
 * Nothing on this screen switches anything.
 */
export function ReadinessScreen({
  countries,
  days,
  saveDays,
}: {
  countries: CountryReadiness[];
  days: number;
  saveDays: (prev: DaysState, fd: FormData) => Promise<DaysState>;
}) {
  return (
    <>
      {countries.length === 0 ? (
        <div className="empty">
          <b>ما في بلدان لسا</b>
          <p>البلدان بتنضاف من «الإدارة العامة ← البلدان».</p>
        </div>
      ) : (
        countries.map((c) => (
          <section key={c.id} className="card" aria-label={c.name}>
            <div className="spread">
              <h2>{c.name}</h2>
              <span className={c.ready ? 'chip chip-ok' : 'chip chip-warn'}>{c.ready ? 'جاهز لكلمة المالك' : 'لسا مش جاهز'}</span>
            </div>
            <ul className="readiness" role="list">
              {c.checks.map((k) => (
                <li key={k.id} data-ok={k.ok ? 'true' : 'false'} data-owner={k.id === 'owner' ? 'true' : undefined}>
                  <span className="mark" aria-hidden="true">{k.id === 'owner' ? '…' : k.ok ? '✓' : '✗'}</span>
                  <span className="grow">
                    <b>{k.title}</b>
                    <small className="note block">{k.line}</small>
                  </span>
                  {k.href && k.action && <Link className="btn btn-ghost" href={k.href}>{k.action}</Link>}
                  <span className="sr-only">{k.id === 'owner' ? 'بإيد المالك' : k.ok ? 'تمام' : 'ناقص'}</span>
                </li>
              ))}
            </ul>
          </section>
        ))
      )}
      <DaysForm days={days} save={saveDays} />
    </>
  );
}

function DaysForm({ days, save }: { days: number; save: (prev: DaysState, fd: FormData) => Promise<DaysState> }) {
  const [state, act, busy] = useActionState(save, {});
  return (
    <details className="card">
      <summary>كم يوم نضيف لازم قبل التشغيل؟</summary>
      <form action={act} className="stack pt">
        <p className="note">هلق لازم {days} يوم ورا بعض بلا ولا فرق مفتوح بمطابقة المخزون (خطة التشغيل بتقترح سبعة). إذا بدك غير رقم، اكتبه هون.</p>
        <div className="field">
          <label htmlFor="gl-days">عدد الأيام</label>
          <input id="gl-days" name="days" className="input" inputMode="numeric" dir="ltr" defaultValue={String(days)} autoComplete="off" required />
        </div>
        {state.error && <p className="err" role="alert">{state.error}</p>}
        {state.ok && <p className="note" role="status">انحفظ</p>}
        <div className="btn-row"><button className="btn" type="submit" disabled={busy}>احفظ</button></div>
      </form>
    </details>
  );
}
