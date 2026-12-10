import Link from 'next/link';
import { db } from '@/core/db';
import { bootstrapToken } from '@/core/env';
import { isSetUp, tokenMatches } from '@/core/auth/setup';
import { SetupForm } from './SetupForm';

export default async function SetupPage({ searchParams }: { searchParams: Promise<{ token?: string }> }) {
  const { token = '' } = await searchParams;
  const done = await isSetUp(db);
  return (
    <main className="auth">
      {done ? (
        <div className="card">
          <h1>النظام جاهز</h1>
          <p className="muted">الحساب الأول انعمل من قبل.</p>
          <Link className="btn btn-primary" href="/login">روح للدخول</Link>
        </div>
      ) : !tokenMatches(token, bootstrapToken()) ? (
        <div className="card">
          <h1>الرابط مو صح</h1>
          <p className="muted">استعمل الرابط اللي أعطاك ياه المسؤول عن التركيب.</p>
        </div>
      ) : (
        <SetupForm token={token} />
      )}
    </main>
  );
}
