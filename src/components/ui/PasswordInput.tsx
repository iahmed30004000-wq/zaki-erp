'use client';

import { useState } from 'react';
import { Icon } from './Icon';

/** A password field with the eye button «إظهار كلمة المرور» (pattern of the OMS kit's Input). */
export function PasswordInput({ name, label, autoComplete = 'current-password', minLength }: { name: string; label: string; autoComplete?: string; minLength?: number }) {
  const [shown, setShown] = useState(false);
  return (
    <div className="field">
      <label htmlFor={name}>{label}</label>
      <div className="input-wrap">
        <input id={name} name={name} className="input" type={shown ? 'text' : 'password'} autoComplete={autoComplete} required minLength={minLength} dir="ltr" />
        <button type="button" aria-label={shown ? 'إخفاء كلمة المرور' : 'إظهار كلمة المرور'} aria-pressed={shown} onClick={() => setShown((s) => !s)}>
          <Icon name={shown ? 'eye-off' : 'eye'} />
        </button>
      </div>
    </div>
  );
}
