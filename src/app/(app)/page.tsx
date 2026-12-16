import Link from 'next/link';
import { requirePermission } from '@/core/auth/guard';
import { capitalOf } from '@/core/capital/capital';
import { openAlert } from '@/core/capital/snapshot';
import { reconcileAlert } from '@/core/stock/reconcile-alert';
import { NeedsRate } from '@/components/ui/NeedsRate';
import { db } from '@/core/db';
import { mergeNotes } from '@/core/ledger/unrated';
import { applyLayout } from '@/core/layout/arrangement';
import { DASHBOARD_CARDS } from '@/core/layout/registry';
import { effectiveLayout } from '@/core/layout/store';
import { formatDecimalString } from '@/core/money/format';
import { periodOf } from '@/core/profit/periods';
import { realProfit } from '@/core/profit/real';
import { todayOf } from '@/core/rates/rates';

const fig = (v: string) => formatDecimalString(v, 3).replace(/(\.\d*?)0+$/, '$1').replace(/\.$/, '');

// Clarity check. Seen first: كلمة ترحيب، البطاقة «ابدأ من هون» بزر واحد، ورقمين كبار (رأس المال والربح الحقيقي هالشهر) لمين إله صلاحيتهم · Behind a tap: كل رقم بيفتح شاشته بـ«كيف انحسب؟»، وكل شي ثاني من القائمة. وإذا الدفاتر ما سكّرت بالليل بيطلع شريط أحمر.
export default async function HomePage() {
  const user = await requirePermission('dashboard.view');
  const layout = await effectiveLayout(db, user, 'DASHBOARD');
  const cards = applyLayout(DASHBOARD_CARDS, layout);
  // The one filled button of this screen, used by whichever state is drawn.
  const today = await todayOf(db);
  const canCapital = user.permissions.has('capital.view');
  const canProfit = user.permissions.has('profit.view');
  const [cap, profit, alert, reconAlert] = await Promise.all([
    canCapital ? capitalOf(db) : Promise.resolve(null),
    canProfit ? realProfit(db, periodOf('month', today).period) : Promise.resolve(null),
    canCapital || canProfit || user.permissions.has('ledger.view') ? openAlert(db) : Promise.resolve(null),
    user.permissions.has('links.manage') ? reconcileAlert(db) : Promise.resolve(null),
  ]);
  const mainAction = <Link className="btn btn-primary" href="/me/layout">{cards.length === 0 ? 'افتح ترتيبي' : 'رتّب واجهتي'}</Link>;
  return (
    <div className="page">
      <div className="page-head">
        <h1>أهلين {user.name}</h1>
        <p>هاي لوحة المهم. كل شاشة بتنضاف هون لما تنبني.</p>
      </div>
      {alert && (
        <section className="card" role="alert" aria-label="تنبيه الدفاتر" style={{ borderColor: 'var(--sys-danger, #b3261e)' }}>
          <h2 style={{ color: 'var(--sys-danger, #b3261e)' }}>الدفاتر ما سكّرت</h2>
          <p>{alert.problems[0]?.message ?? 'في فرق بالقيود.'} <small className="note">فحص ليلة <bdi dir="ltr" className="nw">{alert.day}</bdi></small></p>
          <Link className="btn" href="/money/ledger">افتح دفتر القيود</Link>
        </section>
      )}
      {reconAlert && (
        <section className="card" role="alert" aria-label="تنبيه مطابقة المخزون" style={{ borderColor: 'var(--sys-danger, #b3261e)' }}>
          <h2 style={{ color: 'var(--sys-danger, #b3261e)' }}>في {reconAlert.count} فرق بمطابقة المخزون</h2>
          {reconAlert.lines.map((l) => <p key={l}>{l}</p>)}
          {reconAlert.more > 0 && <p className="note">وفي {reconAlert.more} غيرهم.</p>}
          <p className="note">{reconAlert.step}</p>
          <Link className="btn" href="/stock/reconcile">افتح مطابقة المخزون</Link>
        </section>
      )}
      <NeedsRate note={mergeNotes(cap?.needsRate, profit?.needsRate)} />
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
          ) : c.id === 'capital' && cap ? (
            <Link key={c.id} href="/money/capital" className="card hero" aria-label={c.label} style={{ textDecoration: 'none' }}>
              <span className="note">رأس المال</span>
              <b className="hero-fig"><bdi dir="ltr" className="nw">{fig(cap.total)}</bdi> <small><bdi dir="ltr" className="nw">{cap.base}</bdi></small></b>
            </Link>
          ) : c.id === 'profit' && profit ? (
            <Link key={c.id} href="/money/profit" className="card hero" aria-label={c.label} style={{ textDecoration: 'none' }}>
              <span className="note">الربح الحقيقي هالشهر</span>
              <b className="hero-fig"><bdi dir="ltr" className="nw">{fig(profit.real)}</bdi></b>
            </Link>
          ) : null,
        )
      )}
    </div>
  );
}
