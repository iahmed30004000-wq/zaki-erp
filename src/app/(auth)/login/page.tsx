import { redirect } from 'next/navigation';
import { currentUser } from '@/core/auth/guard';
import { LoginForm } from './LoginForm';

export default async function LoginPage() {
  if (await currentUser()) redirect('/');
  return (
    <main className="auth">
      <div className="auth-box">
        <div className="brand brand-lg"><i>إ</i> الإدارة العامة</div>
        <LoginForm />
      </div>
    </main>
  );
}
