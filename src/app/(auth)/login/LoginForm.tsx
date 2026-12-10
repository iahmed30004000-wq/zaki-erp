'use client';

import { useActionState, useEffect, useState } from 'react';
import { PasswordInput } from '@/components/ui/PasswordInput';
import { login, type LoginState } from './actions';

/** «جرّبت كتير — استنى N ثانية»: counts down, then the form opens again. Remounted for each locked answer. */
function Wait({ seconds, onDone }: { seconds: number; onDone: () => void }) {
  const [left, setLeft] = useState(seconds);
  useEffect(() => {
    if (left <= 0) { onDone(); return; }
    const t = setTimeout(() => setLeft((s) => s - 1), 1000);
    return () => clearTimeout(t);
  }, [left, onDone]);
  return <p className="err" role="alert">جرّبت كتير — استنى {left} ثانية وجرّب</p>;
}

export function LoginForm() {
  const [state, action, pending] = useActionState<LoginState, FormData>(login, {});
  const [done, setDone] = useState<LoginState | null>(null);
  const locked = !!state.lockedSeconds && done !== state;
  return (
    <form action={action} className="card">
      <h1>دخول</h1>
      <div className="field">
        <label htmlFor="email">الإيميل</label>
        <input id="email" name="email" className="input" type="email" inputMode="email" autoComplete="username" required dir="ltr" defaultValue={state.email} />
      </div>
      <PasswordInput name="password" label="كلمة المرور" />
      {state.needCode && (
        <div className="field">
          <label htmlFor="code">رمز التحقق</label>
          <input id="code" name="code" className="input" inputMode="numeric" autoComplete="one-time-code" maxLength={8} dir="ltr" required />
        </div>
      )}
      {state.error && !state.lockedSeconds && <p className="err" role="alert">{state.error}</p>}
      {locked && <Wait key={state.lockedSeconds} seconds={state.lockedSeconds!} onDone={() => setDone(state)} />}
      <button className="btn btn-primary" type="submit" disabled={pending || locked}>{pending ? 'لحظة…' : 'ادخل'}</button>
    </form>
  );
}
