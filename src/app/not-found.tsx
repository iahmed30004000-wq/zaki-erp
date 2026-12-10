import Link from 'next/link';

export default function NotFound() {
  return (
    <main className="auth">
      <div className="card">
        <h1>الصفحة مو موجودة</h1>
        <p className="muted">يمكن الرابط قديم.</p>
        <Link className="btn btn-primary" href="/">للرئيسية</Link>
      </div>
    </main>
  );
}
