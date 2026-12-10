import Link from 'next/link';
import { requirePermission } from '@/core/auth/guard';
import { db } from '@/core/db';
import { applyLayout } from '@/core/layout/arrangement';
import { DASHBOARD_CARDS } from '@/core/layout/registry';
import { effectiveLayout } from '@/core/layout/store';

// Clarity check. Seen first: كلمة ترحيب والبطاقة «ابدأ من هون» بزر واحد · Behind a tap: كل شي ثاني، من القائمة.
export default async function HomePage() {
  const user = await requirePermission('dashboard.view');
  const layout = await effectiveLayout(db, user, 'DASHBOARD');
  const cards = applyLayout(DASHBOARD_CARDS, layout);
  // The one filled button of this screen, used by whichever state is drawn.
  const mainAction = <Link className="btn btn-primary" href="/me/layout">{cards.length === 0 ? 'افتح ترتيبي' : 'رتّب واجهتي'}</Link>;
  return (
    <div className="page">
      <div className="page-head">
        <h1>أهلين {user.name}</h1>
        <p>هاي لوحة المهم. كل شاشة بتنضاف هون لما تنبني.</p>
      </div>
      {cards.length === 0 ? (
        <div className="empty">
          <b>ما في بطاقات ظاهرة</b>
          <p>رتّب الرئيسية من «ترتيبي» وارجع بطاقة.</p>
          {mainAction}
        </div>
      ) : (
        cards.map((c) =>
          c.id === 'start' ? (
            <section key={c.id} className="card" aria-label={c.label}>
              <h2>{c.label}</h2>
              <p className="muted">النظام جاهز: ادخل، اعمل أدوار لفريقك، ورتّب الواجهة لكل دور.</p>
              <div className="btn-row">
                {mainAction}
              </div>
            </section>
          ) : null,
        )
      )}
    </div>
  );
}
