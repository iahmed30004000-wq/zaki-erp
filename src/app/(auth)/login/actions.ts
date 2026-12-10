'use server';

import { redirect } from 'next/navigation';
import { z } from 'zod';
import { db } from '@/core/db';
import { attemptLogin } from '@/core/auth/login';
import { endSession, startSession } from '@/core/auth/guard';

export interface LoginState {
  error?: string;
  needCode?: boolean;
  lockedSeconds?: number;
  email?: string;
}

const Form = z.object({ email: z.string().min(3).max(200), password: z.string().min(1).max(200), code: z.string().max(12).optional() });

/** Public by nature: this is how somebody becomes a person the other doors know. */
export async function login(_prev: LoginState, formData: FormData): Promise<LoginState> {
  const parsed = Form.safeParse({ email: formData.get('email'), password: formData.get('password'), code: formData.get('code') || undefined });
  if (!parsed.success) return { error: 'اكتب الإيميل وكلمة المرور' };
  const { email, password, code } = parsed.data;
  const r = await attemptLogin(db, { email, password, code });
  if (r.ok) {
    await startSession(r.userId);
    redirect('/');
  }
  switch (r.reason) {
    case 'locked': return { email, lockedSeconds: r.seconds, error: 'جرّبت كتير — استنى شوي' };
    case 'totp': return { email, needCode: true };
    case 'badcode': return { email, needCode: true, error: 'الرمز مو صح' };
    default: return { email, error: 'الإيميل أو كلمة المرور مو صح' };
  }
}

export async function logout(): Promise<void> {
  await endSession();
  redirect('/login');
}
