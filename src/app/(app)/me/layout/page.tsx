import { Arranger } from '@/components/screens/Arranger';
import { requireUser } from '@/core/auth/guard';
import { db } from '@/core/db';
import { NAV_ITEMS, surfaces, visibleNav } from '@/core/layout/registry';
import { effectiveLayout, roleLayout, userLayout } from '@/core/layout/store';
import { resetMine, saveMine } from './actions';

// Clarity check. Seen first: ترتيب القائمة وزر «احفظ» · Behind a tap: بطاقات الرئيسية وأعمدة الجداول (تبويب لكل واحد).
export default async function MyLayoutPage({ searchParams }: { searchParams: Promise<{ s?: string }> }) {
  const user = await requireUser();
  const { s } = await searchParams;
  const all = surfaces();
  const surface = all.find((x) => x.surface === s) ?? all[0];
  const visible = new Set(visibleNav(user.permissions).map((n) => n.id));
  const entries = surface.surface === 'SIDEBAR' ? NAV_ITEMS.filter((n) => visible.has(n.id)).map((n) => ({ id: n.id, label: n.label })) : surface.entries;
  const own = await userLayout(db, user.id, surface.surface);
  const effective = await effectiveLayout(db, user, surface.surface);
  const base = await roleLayout(db, user.roleId, surface.surface);
  return (
    <div className="page">
      <div className="page-head">
        <h1>ترتيبي</h1>
        <p>رتّب شاشاتك فوق ترتيب المالك. هاد بيغيّر شكل القائمة عندك بس — ما بيفتح ولا بيسكّر شي.</p>
      </div>
      <div className="chips tabs" role="tablist" aria-label="شو بدك ترتّب">
        {all.map((x) => (
          <a key={x.surface} className="chipbtn" role="tab" aria-selected={x.surface === surface.surface} href={`/me/layout?s=${encodeURIComponent(x.surface)}`}>{x.label}</a>
        ))}
      </div>
      <section className="card">
        <h2>{surface.label}</h2>
        <p className="note">{surface.note}{base ? ' · المالك رتّبها لدورك.' : ''}{own ? ' · عندك ترتيب خاص.' : ''}</p>
        <Arranger
          key={surface.surface}
          entries={entries}
          initial={own ?? effective}
          withSlots={surface.surface === 'SIDEBAR'}
          save={async (l) => { 'use server'; await saveMine(surface.surface, l); }}
          reset={async () => { 'use server'; await resetMine(surface.surface); }}
        />
      </section>
    </div>
  );
}
