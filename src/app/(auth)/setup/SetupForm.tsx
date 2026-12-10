'use client';

import { useActionState } from 'react';
import { PasswordInput } from '@/components/ui/PasswordInput';
import { setupOwner, type SetupState } from './actions';

export function SetupForm({ token }: { token: string }) {
  const [state, action, pending] = useActionState<SetupState, FormData>(setupOwner, {});
  return (
    <form action={action} className="card">
      <h1>أول تشغيل</h1>
      <p className="muted">اعمل حساب المالك. هاد الرابط بيشتغل مرة وحدة بس.</p>
      <input type="hidden" name="token" value={token} />
      <div className="field">
        <label htmlFor="name">الاسم</label>
        <input id="name" name="name" className="input" autoComplete="name" required />
      </div>
      <div className="field">
        <label htmlFor="email">الإيميل</label>
        <input id="email" name="email" type="email" className="input" autoComplete="username" required dir="ltr" />
      </div>
      <PasswordInput name="password" label="كلمة المرور (10 أحرف أو أكتر)" autoComplete="new-password" minLength={10} />
      {state.error && <p className="err" role="alert">{state.error}</p>}
      <button className="btn btn-primary" type="submit" disabled={pending}>{pending ? 'لحظة…' : 'ابدأ'}</button>
    </form>
  );
}
