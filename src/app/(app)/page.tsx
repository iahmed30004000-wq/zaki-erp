import Link from 'next/link';
import { KpiCard, RangePicker, TypeBars } from '@/components/screens/HomeBlocks';
import { RecentMoves } from '@/components/screens/RecentMoves';
import { SalesChart } from '@/components/screens/SalesChart';
import { AlertCard } from '@/components/ui/AlertCard';
import { NeedsRate } from '@/components/ui/NeedsRate';
import { requirePermission } from '@/core/auth/guard';
import { capitalOf } from '@/core/capital/capital';
import { openAlert } from '@/core/capital/snapshot';
import { db } from '@/core/db';
import { RANGES, axisOf, capitalNights, changeOf, expensesByType, homeFigures, rangeKey, rangeOf, sparkOf } from '@/core/home/dashboard';
import { homeAlerts, homeCards, omsLinkSummary, waitingFor, type AlertPart, type LinkSummary } from '@/core/home/summary';
import { applyLayout } from '@/core/layout/arrangement';
import { DASHBOARD_CARDS } from '@/core/layout/registry';
import { effectiveLayout } from '@/core/layout/store';
import { mergeNotes } from '@/core/ledger/unrated';
import { formatDecimalString } from '@/core/money/format';
import { realProfit } from '@/core/profit/real';
import { todayOf } from '@/core/rates/rates';
import { listMoves } from '@/core/stock/moves';
import { reconcileAlert } from '@/core/stock/reconcile-alert';

const fig = (v: string, places = 2) => formatDecimalString(v, places).replace(/(\.\d*?)0+$/, '$1').replace(/\.$/, '');
const CHIP: Record<LinkSummary['tone'], string> = { ok: 'chip chip-ok', warn: 'chip chip-warn', bad: 'chip chip-bad', off: 'chip' };
/** How many of the latest moves the table turns through; the whole history is its own screen. */
const LATEST = 60;
const KPIS = ['capital', 'sales', 'expenses', 'profit'];
const DRAWINGS = ['chart', 'types'];
const PANELS = ['waiting', 'links', 'start'];

// Clarity check. Seen first: كلمة ترحيب واختيار المدة، وإذا في شي بطاقة تنبيه وحدة، ثم أربع أرقام (رأس المال، المبيعات، المصاريف، الربح الحقيقي) كل رقم مع قديش تغيّر عن المدة اللي قبلها، وتحتهم رسم المبيعات جنب المصاريف حسب النوع، ثم شو ناطر قرارك وحالة الربط، وآخر حركات المخزون — كلو حسب صلاحيات الشخص وترتيبه · Behind a tap: كل رقم بيفتح شاشته، والرسم بيقول رقم كل يوم لما تأشّر عليه أو بيصير جدول، وجدول الحركات إله فلتر وترتيب وصفحات. وإذا الدفاتر ما سكّرت، أو المخزون فيه فرق، أو في مبالغ بلا سعر صرف، بتطلع بطاقة تنبيه وحدة فوق فيها كل شي مع طريقة تصليحه. Blocks: the owner chose this dashboard look (1/1), so the home has its own limit (`LIMITS.homeBlocks`).
export default async function HomePage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const user = await requirePermission('dashboard.view');
  const sp = await searchParams;
  const layout = await effectiveLayout(db, user, 'DASHBOARD');
  const cards = applyLayout(DASHBOARD_CARDS, layout);
  const range = rangeOf(rangeKey(typeof sp.r === 'string' ? sp.r : undefined), await todayOf(db));
  const can = (k: string) => user.permissions.has(k);
  const show = (id: string) => cards.some((c) => c.id === id);
  const [cap, nights, figures, profit, types, moves, alert, reconAlert, link, waiting] = await Promise.all([
    can('capital.view') ? capitalOf(db) : null,
    can('capital.view') && show('capital') ? capitalNights(db, range.now) : [],
    can('profit.view') ? homeFigures(db, range) : null,
    // the figure of the profit screen itself, with its note on the lines no total could count
    can('profit.view') ? realProfit(db, range.now) : null,
    can('profit.view') && show('types') ? expensesByType(db, range.now) : null,
    can('items.view') && show('moves') ? listMoves(db, { withCost: false, take: LATEST }) : null,
    can('capital.view') || can('profit.view') || can('ledger.view') ? openAlert(db) : null,
    can('links.manage') ? reconcileAlert(db) : null,
    can('links.manage') && show('links') ? omsLinkSummary(db) : null,
    show('waiting') && (can('proposals.decide') || can('damage.approve') || can('counts.approve')) ? waitingFor(db, user) : null,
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
  // The one filled button of this screen, used by whichever state is drawn (before the cards: «start» draws it too).
  const mainAction = <Link className="btn btn-primary" href="/me/layout">{cards.length === 0 ? 'افتح ترتيبي' : 'رتّب واجهتي'}</Link>;
  const drawn = (ids: string[]) => shown.filter((c) => ids.includes(c.id)).map((c) => ({ id: c.id, node: draw(c) })).filter((c) => c.node !== null);
  const kpis = drawn(KPIS), drawings = drawn(DRAWINGS), panels = drawn(PANELS), table = drawn(['moves']);
  const long = RANGES.find((r) => r.key === range.key)!.long;
  return (
    <div className="page page-wide">
      <div className="dash-head">
        <div className="page-head">
          <h1>أهلين {user.name}</h1>
          <p>{figures || cap ? `${long}، مقارنة بالمدة اللي قبلها.` : 'أهم شي اليوم بنظرة وحدة.'}</p>
        </div>
        {(figures || cap) && <RangePicker value={range.key} />}
      </div>
      {/* the alert first (on the phone too, above the fold), then the figures, the drawings, what waits, and the latest moves */}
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
      {kpis.length > 0 && <div className="dash-kpis">{kpis.map((c) => c.node)}</div>}
      {drawings.length > 0 && <div className="dash-draw">{drawings.map((c) => c.node)}</div>}
      {panels.length > 0 && <div className="dash-cols">{panels.map((c) => c.node)}</div>}
      {table.map((c) => c.node)}
    </div>
  );

  function draw(c: (typeof shown)[number]): React.ReactNode {
    // a comparison only against a time whose every line could be counted
    const against = (now: string, before: string, lowerIsBetter = false) => (figures?.comparable ? changeOf(now, before, lowerIsBetter) : null);
    const noteOf = (change: unknown) => (change ? 'عن اللي قبلها' : figures?.comparable ? 'ما في قبلها للمقارنة' : 'اللي قبلها ناقصها سعر صرف');
    if (c.id === 'capital' && cap) {
      // the last night before the range (when one was kept) is what the capital is measured against
      const first = nights[0] && nights[0].day < range.now.from ? nights[0].capital : null;
      const change = first ? changeOf(cap.total, first) : null;
      return <KpiCard key={c.id} label={c.label} value={cap.total} unit={cap.base} href="/money/capital" change={change} note={change ? 'عن أول المدة' : 'المجموع هلق'} spark={sparkOf([...nights.map((n) => n.capital), cap.total])} />;
    }
    if (c.id === 'sales' && figures) {
      const change = against(figures.sales.now, figures.sales.before);
      return <KpiCard key={c.id} label={c.label} value={figures.sales.now} href="/money/profit" change={change} note={noteOf(change)} spark={sparkOf(figures.sales.days)} />;
    }
    if (c.id === 'expenses' && figures) {
      const change = against(figures.expenses.now, figures.expenses.before, true);
      return <KpiCard key={c.id} label={c.label} value={figures.expenses.now} href="/money/expenses" change={change} note={noteOf(change)} spark={sparkOf(figures.expenses.days)} />;
    }
    if (c.id === 'profit' && figures && profit) {
      const change = against(profit.real, figures.profit.before);
      return <KpiCard key={c.id} label={c.label} value={profit.real} href="/money/profit" change={change} note={noteOf(change)} spark={sparkOf(figures.profit.days)} />;
    }
    if (c.id === 'chart' && figures) {
      const axis = axisOf(figures.chart.flatMap((p) => [p.now, p.before]));
      const zero = (v: string) => /^0(\.0*)?$/.test(v);
      return (
        <SalesChart
          key={`${c.id}-${range.key}`}
          title="المبيعات"
          total={fig(figures.sales.now)}
          change={against(figures.sales.now, figures.sales.before)}
          ticks={axis.ticks}
          empty={figures.chart.every((p) => zero(p.now) && zero(p.before))}
          points={figures.chart.map((p) => ({ label: p.label, tick: p.tick, now: fig(p.now), before: fig(p.before), atNow: axis.place(p.now), atBefore: axis.place(p.before), change: against(p.now, p.before) }))}
        />
      );
    }
    if (c.id === 'types' && types && figures) return <TypeBars key={c.id} title={c.label} total={figures.expenses.now} rows={types} />;
    if (c.id === 'moves' && moves) {
      // the sizes in order, as whole numbers: the screen sorts by them and never reads a quantity as a number
      const sizes = [...moves.rows].sort((a, b) => bySize(a.qty, b.qty)).map((m) => m.id);
      const rank = new Map(sizes.map((id, i) => [id, i]));
      return (
        <RecentMoves
          key={c.id}
          title={c.label}
          rows={moves.rows.map((m, i) => ({
            id: m.id, order: i, item: m.itemName, sub: [m.variantLabel, m.batchNumber].filter(Boolean).join(' · '), kind: m.label, warehouse: m.warehouseName, day: m.day,
            way: /^-?0(\.0*)?$/.test(m.qty) ? ('price' as const) : m.qty.startsWith('-') ? ('out' as const) : ('in' as const), qty: fig(m.qty, 3), rank: rank.get(m.id) ?? 0,
          }))}
        />
      );
    }
    if (c.id === 'links' && link)
      return (
        <Link key={c.id} href="/links" className="card figure">
          <h2>{c.label}</h2>
          <span className={`${CHIP[link.tone]} chip-big`}>{link.word}</span>
          <small className="note">{link.line}</small>
        </Link>
      );
    if (c.id === 'waiting' && waiting)
      return (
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
      );
    if (c.id === 'start')
      return (
        <section key={c.id} className="card" aria-label={c.label}>
          <h2>{c.label}</h2>
          <p className="muted">رتّب الواجهة متل ما بيريّحك، أو اقرا شرح كل شاشة.</p>
          <div className="btn-row">{mainAction}<Link className="btn" href="/learn">تعرّف أكتر</Link></div>
        </section>
      );
    return null;
  }
}

/** Two quantities («-12.000») by their size, read as text: the longer whole part is the bigger, then letter by letter. */
function bySize(a: string, b: string): number {
  const x = a.replace('-', ''), y = b.replace('-', '');
  return x.length - y.length || (x < y ? -1 : x > y ? 1 : 0);
}
