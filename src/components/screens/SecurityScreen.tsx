'use client';

import { useActionState, useState } from 'react';
import type { SecurityState } from '@/app/(app)/me/security/actions';

type Begin = () => Promise<SecurityState>;
type Act = (prev: SecurityState, fd: FormData) => Promise<SecurityState>;

/** The second step of the sign-in, for the person's own account: on or off, with the secret shown once and proved by a first code. */
export function SecurityScreen({ on, begin, enable, disable }: { on: boolean; begin: Begin; enable: Act; disable: Act }) {
  return on ? <Off disable={disable} /> : <On begin={begin} enable={enable} />;
}

function On({ begin, enable }: { begin: Begin; enable: Act }) {
  const [shown, setShown] = useState<SecurityState>({});
  const [state, action, pending] = useActionState<SecurityState, FormData>(enable, {});
  const s = state.secret ? state : shown;
  return (
    <section className="card" aria-label="تشغيل الخطوة التانية">
      <p><span className="chip">مطفية</span></p>
      {!s.secret ? (
        <button type="button" className="btn" onClick={async () => setShown(await begin())}>شغّل الخطوة التانية</button>
      ) : (
        <form action={action} style={{ display: 'grid', gap: 14 }}>
          <p className="note">افتح تطبيق المصادقة على جوالك وأضف حساب بالإدخال اليدوي بهالمفتاح، بعدين اكتب الرمز اللي بيطلعلك.</p>
          <p><b dir="ltr" className="nw" style={{ fontSize: 18, letterSpacing: 2, userSelect: 'all' }}>{s.secret.replace(/(.{4})/g, '$1 ').trim()}</b></p>
          <input type="hidden" name="secret" value={s.secret} />
          <input type="hidden" name="uri" value={s.uri ?? ''} />
          <div className="field"><label htmlFor="sc-code">الرمز من التطبيق</label><input id="sc-code" name="code" className="input" inputMode="numeric" dir="ltr" autoComplete="one-time-code" required /></div>
          {(state.error || shown.error) && <p className="err" role="alert">{state.error ?? shown.error}</p>}
          <p className="note">بعد التشغيل بتنسجّل خروج من كل الأجهزة وبتفوت من جديد بكلمة المرور والرمز.</p>
          <button className="btn btn-primary" type="submit" disabled={pending}>أكّد وشغّل</button>
        </form>
      )}
      {shown.error && !s.secret && <p className="err" role="alert">{shown.error}</p>}
    </section>
  );
}

function Off({ disable }: { disable: Act }) {
  const [state, action, pending] = useActionState<SecurityState, FormData>(disable, {});
  return (
    <section className="card" aria-label="إطفاء الخطوة التانية">
      <p><span className="chip chip-ok">شغّالة</span></p>
      <details>
        <summary>طفّيها</summary>
        <form action={action} style={{ display: 'grid', gap: 14, paddingTop: 10 }}>
          <p className="note">لازم كلمة المرور ورمز حالي من التطبيق. بعدها بتنسجّل خروج من كل الأجهزة.</p>
          <div className="field"><label htmlFor="sc-pw">كلمة المرور</label><input id="sc-pw" name="password" type="password" className="input" autoComplete="current-password" required /></div>
          <div className="field"><label htmlFor="sc-c2">الرمز من التطبيق</label><input id="sc-c2" name="code" className="input" inputMode="numeric" dir="ltr" autoComplete="one-time-code" required /></div>
          {state.error && <p className="err" role="alert">{state.error}</p>}
          <button className="btn" type="submit" disabled={pending}>طفّي الخطوة التانية</button>
        </form>
      </details>
    </section>
  );
}
