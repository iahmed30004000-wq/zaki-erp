'use server';

import { redirect } from 'next/navigation';
import { bootstrapToken } from '@/core/env';
import { db } from '@/core/db';
import { createOwner, tokenMatches } from '@/core/auth/setup';
import { startSession } from '@/core/auth/guard';

export interface SetupState {
  error?: string;
}

/** Public by nature, and guarded by the bootstrap token plus «no user exists yet». */
export async function setupOwner(_prev: SetupState, formData: FormData): Promise<SetupState> {
  const token = String(formData.get('token') ?? '');
  if (!tokenMatches(token, bootstrapToken())) return { error: 'الرابط مو صح' };
  const r = await createOwner(db, {
    name: String(formData.get('name') ?? ''),
    email: String(formData.get('email') ?? ''),
    password: String(formData.get('password') ?? ''),
  });
  if (!r.ok) {
    if (r.error === 'closed') return { error: 'النظام انعمل من قبل — ادخل من صفحة الدخول' };
    if (r.error === 'weak') return { error: 'كلمة المرور لازم تكون 10 أحرف أو أكتر' };
    return { error: 'الإيميل مو صح' };
  }
  await startSession(r.userId);
  redirect('/');
}
