import Link from 'next/link';
import { Icon } from '@/components/ui/Icon';
import { requireUser } from '@/core/auth/guard';
import { NAV_GROUPS, visibleNav } from '@/core/layout/registry';
import { EVERY_DAY, QUESTIONS, SCREENS, SECTIONS, THE_ROAD, WHAT_IT_IS, WORDS } from '@/core/learn/guide';

// Clarity check. Seen first: شو هالنظام بثلاث جمل، وتحته طريق البضاعة من الشراء للربح بست خطوات · Behind a tap: شرح كل شاشة مجمّع حسب أقسام القائمة (وكل شاشة بتنفتح من شرحها)، ومعاني الكلمات، والأسئلة اللي بتتكرر. No filled button: this screen only reads.
export default async function LearnPage() {
  const user = await requireUser();
  // a person is told about the screens they can open, and no others
  const mine = visibleNav(user.permissions).filter((n) => SCREENS[n.id]);
  const byId = new Map(mine.map((n) => [n.id, n]));
  const day = EVERY_DAY.flatMap((d) => {
    const n = byId.get(d.id);
    return n ? [{ ...d, href: n.href, label: n.label }] : [];
  });
  const sections = NAV_GROUPS.map((g) => ({ ...g, lines: mine.filter((n) => n.group === g.key) })).filter((g) => g.lines.length > 0);
  return (
    <div className="page">
      <div className="page-head">
        <h1>تعرّف أكتر</h1>
        <p>النظام كله بكلام بسيط. اضغط على أي عنوان تحت ليفتح شرحه.</p>
      </div>

      <section className="card stack" aria-labelledby="learn-what">
        <h2 id="learn-what">شو هالنظام؟</h2>
        {WHAT_IT_IS.map((t) => <p key={t}>{t}</p>)}
        <ol className="learn-road">
          {THE_ROAD.map((s) => (
            <li key={s.title}><b>{s.title}</b><span>{s.text}</span></li>
          ))}
        </ol>
      </section>

      {day.length > 0 && (
        <section className="card" aria-labelledby="learn-day">
          <h2 id="learn-day">شو بتعمل كل يوم؟</h2>
          <div className="home-lines">
            {day.map((d) => (
              <Link key={d.id} href={d.href}>
                <span className="grow">{d.text}</span>
                <small className="note">{d.label}</small>
                <Icon name="chevron-left" />
              </Link>
            ))}
          </div>
        </section>
      )}

      <section className="card" aria-labelledby="learn-screens">
        <h2 id="learn-screens">كل شاشة شو بتعمل</h2>
        {sections.map((g) => (
          <details key={g.key} className="learn-sec">
            <summary>
              <Icon name={g.icon} />
              <span className="grow"><b>{g.label}</b><small className="note">{SECTIONS[g.key]}</small></span>
              <Icon name="chevron-down" />
            </summary>
            <div className="learn-body">
              {g.lines.map((n) => (
                <Link key={n.id} href={n.href} className="learn-line">
                  <b>{n.label}</b>
                  <span>{SCREENS[n.id]}</span>
                </Link>
              ))}
            </div>
          </details>
        ))}
      </section>

      <section className="card" aria-labelledby="learn-more">
        <h2 id="learn-more">كلمات وأسئلة</h2>
        <details className="learn-sec">
          <summary>
            <Icon name="search" />
            <span className="grow"><b>شو معنى هالكلمة؟</b><small className="note">الكلمات اللي بتشوفها بالشاشات.</small></span>
            <Icon name="chevron-down" />
          </summary>
          <dl className="learn-body">
            {WORDS.map((w) => <div key={w.word} className="learn-line"><dt>{w.word}</dt><dd>{w.text}</dd></div>)}
          </dl>
        </details>
        {QUESTIONS.map((x) => (
          <details key={x.q} className="learn-sec">
            <summary>
              <Icon name="information" />
              <span className="grow"><b>{x.q}</b></span>
              <Icon name="chevron-down" />
            </summary>
            <div className="learn-body"><p>{x.a}</p></div>
          </details>
        ))}
      </section>
    </div>
  );
}
