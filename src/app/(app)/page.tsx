import Link from 'next/link';
import { requirePermission } from '@/core/auth/guard';
import { capitalOf } from '@/core/capital/capital';
import { openAlert } from '@/core/capital/snapshot';
import { reconcileAlert } from '@/core/stock/reconcile-alert';
import { AlertCard } from '@/components/ui/AlertCard';
import { NeedsRate } from '@/components/ui/NeedsRate';
import { db } from '@/core/db';
import { homeAlerts, homeCards, omsLinkSummary, waitingFor, type AlertPart, type LinkSummary } from '@/core/home/summary';
import { mergeNotes } from '@/core/ledger/unrated';
import { applyLayout } from '@/core/layout/arrangement';
import { DASHBOARD_CARDS } from '@/core/layout/registry';
import { effectiveLayout } from '@/core/layout/store';
import { formatDecimalString } from '@/core/money/format';
import { periodOf } from '@/core/profit/periods';
import { realProfit } from '@/core/profit/real';
import { todayOf } from '@/core/rates/rates';

const fig = (v: string) => formatDecimalString(v, 3).replace(/(\.\d*?)0+$/, '$1').replace(/\.$/, '');
const CHIP: Record<LinkSummary['tone'], string> = { ok: 'chip chip-ok', warn: 'chip chip-warn', bad: 'chip chip-bad', off: 'chip' };
/** The cards that are one figure or one word: they sit in the row on top. */
const FIGURE_CARDS = new Set(['capital', 'profit', 'links']);

// Clarity check. Seen first: كلمة ترحيب، وإذا في شي بطاقة تنبيه وحدة، وسطر أرقام (رأس المال، الربح الحقيقي هالشهر، وحالة الربط مع نظام الطلبات بكلمة وحدة)، وتحته عمودين: شو ناطر قرارك سطر لكل نوع، و«ابدأ» — كلو حسب صلاحيات الشخص · Behind a tap: كل بطاقة بتفتح شاشتها. وإذا الدفاتر ما سكّرت، أو المخزون فيه فرق، أو في مبالغ بلا سعر صرف، بتطلع بطاقة تنبيه وحدة فوق فيها كل شي مع طريقة تصليحه، وبطاقة «ابدأ» بتتنحّى لتضل خمس بطاقات.
export default async function HomePage() {
  const user = await requirePermission('dashboard.view');
  const layout = await effectiveLayout(db, user, 'DASHBOARD');
  const cards = applyLayout(DASHBOARD_CARDS, layout);
  const today = await todayOf(db);
  const can = (k: string) => user.permissions.has(k);
  const show = (id: string) => cards.some((c) => c.id === id);
  const [cap, profit, alert, reconAlert, link, waiting] = await Promise.all([
    can('capital.view') ? capitalOf(db) : Promise.resolve(null),
    can('profit.view') ? realProfit(db, periodOf('month', today).period) : Promise.resolve(null),
    can('capital.view') || can('profit.view') || can('ledger.view') ? openAlert(db) : Promise.resolve(null),
    can('links.manage') ? reconcileAlert(db) : Promise.resolve(null),
    can('links.manage') && show('links') ? omsLinkSummary(db) : Promise.resolve(null),
    show('waiting') && (can('proposals.decide') || can('damage.approve') || can('counts.approve')) ? waitingFor(db, user) : Promise.resolve(null),
  ]);
  // Every alert of the day in ONE card (owner, 28/12): a part per alert, each with its own way to fix it.
  const unrated = mergeNotes(cap?.needsRate, profit?.needsRate);
  const alerts: (AlertPart & { body: React.ReactNode })[] = [];
  if (alert)
    alerts.push({
      id: 'ledger', title: 'الدفاتر ما سكّرت', tone: 'bad', href: '/money/ledger', action: 'افتح دفتر القيود',
      body: <p>{alert.problems[0]?.message ?? 'في فرق بالقيود.'} <small className="note">فحص ليلة <bdi dir="ltr" className="nw">{alert.day}</bdi></small></p>,
    });
  if (reconAlert)
    alerts.push({
      id: 'recon', title: `في ${reconAlert.count} فرق بمطابقة المخزون`, tone: 'bad', href: '/stock/reconcile', action: 'افتح مطابقة المخزون',
      body: (
        <>
          {reconAlert.lines.map((l) => <p key={l}>{l}</p>)}
          {reconAlert.more > 0 && <p className="note">وفي {reconAlert.more} غيرهم.</p>}
          <p className="note">{reconAlert.step}</p>
        </>
      ),
    });
  if (unrated && unrated.lines > 0) alerts.push({ id: 'rates', title: 'في مبالغ ما انحسبت', tone: 'warn', body: <NeedsRate note={unrated} inAlert /> });
  const card = homeAlerts(alerts);
  const bodyOf = new Map(alerts.map((a) => [a.id, a.body]));
  const shown = homeCards(cards, card !== null);
  const figures = shown.filter((c) => FIGURE_CARDS.has(c.id));
  const panels = shown.filter((c) => !FIGURE_CARDS.has(c.id));
  // The one filled button of this screen, used by whichever state is drawn.
  const mainAction = <Link className="btn btn-primary" href="/me/layout">{cards.length === 0 ? 'افتح ترتيبي' : 'رتّب واجهتي'}</Link>;
  return (
    <div className="page page-wide">
      <div className="page-head">
        <h1>أهلين {user.name}</h1>
        <p>أهم شي اليوم بنظرة وحدة: المال، الربط مع نظام الطلبات، وشو ناطر قرارك.</p>
      </div>
      {/* the alert first (on the phone too, above the fold), then the figures in one row, then the rest in two columns */}
      {card && (
        <AlertCard label="تنبيهات اليوم" title={card.title} tone={card.tone} href={card.href} action={card.action}>
          {card.parts.length === 0
            ? alerts[0].body
            : card.parts.map((a) => (
                <div key={a.id} className="alert-part">
                  <h3>{a.title}</h3>
                  {bodyOf.get(a.id)}
                  {a.href && a.action && <Link className="btn" href={a.href}>{a.action}</Link>}
                </div>
              ))}
        </AlertCard>
      )}
      {cards.length === 0 && (
        <div className="empty">
          <b>ما في بطاقات ظاهرة</b>
          <p>رتّب الرئيسية من «ترتيبي» وارجع بطاقة.</p>
          {mainAction}
        </div>
      )}
      {figures.length > 0 && <div className="dash-figures">{figures.map(draw)}</div>}
      {panels.length > 0 && <div className="dash-cols">{panels.map(draw)}</div>}
    </div>
  );

  function draw(c: (typeof shown)[number]) {
    return c.id === 'start' ? (
      <section key={c.id} className="card" aria-label={c.label}>
        <h2>{c.label}</h2>
        <p className="muted">النظام جاهز: ادخل، اعمل أدوار لفريقك، ورتّب الواجهة لكل دور.</p>
        <div className="btn-row">{mainAction}<Link className="btn" href="/learn">تعرّف أكتر</Link></div>
      </section>
    ) : c.id === 'capital' && cap ? (
      <Link key={c.id} href="/money/capital" className="card figure" aria-label={c.label}>
        <span className="note">رأس المال</span>
        <b className="hero-fig"><bdi dir="ltr" className="nw">{fig(cap.total)}</bdi> <small><bdi dir="ltr" className="nw">{cap.base}</bdi></small></b>
      </Link>
    ) : c.id === 'profit' && profit ? (
      <Link key={c.id} href="/money/profit" className="card figure" aria-label={c.label}>
        <span className="note">الربح الحقيقي هالشهر</span>
        <b className="hero-fig"><bdi dir="ltr" className="nw">{fig(profit.real)}</bdi></b>
      </Link>
    ) : c.id === 'links' && link ? (
      <Link key={c.id} href="/links" className="card figure">
        <span className="note">{c.label}</span>
        <span className={`${CHIP[link.tone]} chip-big`}>{link.word}</span>
        <small className="note">{link.line}</small>
      </Link>
    ) : c.id === 'waiting' && waiting ? (
      <section key={c.id} className="card" aria-label={c.label}>
        <h2>{c.label}</h2>
        {waiting.length === 0 ? (
          <p className="muted">كل شي محسوم، ما في شي ناطرك.</p>
        ) : (
          <div className="home-lines">
            {waiting.map((w) => (
              <Link key={w.id} href={w.href}>
                <span className="grow">{w.label}</span>
                <span className="chip chip-warn"><bdi dir="ltr" className="nw">{w.count}</bdi></span>
              </Link>
            ))}
          </div>
        )}
      </section>
    ) : null;
  }
}
