import Link from 'next/link';

export default function Forbidden() {
  return (
    <main className="auth">
      <div className="card">
        <h1>ما عندك صلاحية</h1>
        <p className="muted">هاي الشاشة مو من صلاحيات دورك. اطلب من المالك إذا بتحتاجها.</p>
        <Link className="btn btn-primary" href="/">للرئيسية</Link>
      </div>
    </main>
  );
}
