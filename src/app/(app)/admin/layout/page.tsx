import Link from 'next/link';
import { Arranger } from '@/components/screens/Arranger';
import { requirePermission } from '@/core/auth/guard';
import { db } from '@/core/db';
import { NAV_ITEMS, surfaces } from '@/core/layout/registry';
import { roleLayout } from '@/core/layout/store';
import { clearForRole, saveForRole } from './actions';

// Clarity check. Seen first: الدور والشاشة اللي بترتّبها وقائمة الأسطر وزر «احفظ» · Behind a tap: تثبيت وإخفاء ونقل كل سطر.
export default async function LayoutPage({ searchParams }: { searchParams: Promise<{ r?: string; s?: string }> }) {
  await requirePermission('layout.manage');
  const { r, s } = await searchParams;
  const roles = await db.role.findMany({ include: { permissions: true }, orderBy: [{ isSystem: 'desc' }, { createdAt: 'asc' }, { name: 'asc' }] });
  const role = roles.find((x) => x.id === r) ?? roles[0];
  const all = surfaces();
  const surface = all.find((x) => x.surface === s) ?? all[0];
  const held = new Set(role.permissions.map((p) => p.permission));
  const entries = surface.surface === 'SIDEBAR'
    ? NAV_ITEMS.filter((n) => n.permission === null || held.has(n.permission)).map((n) => ({ id: n.id, label: n.label }))
    : surface.entries;
  const base = await roleLayout(db, role.id, surface.surface);
  const q = (rid: string, sf: string) => `/admin/layout?r=${rid}&s=${encodeURIComponent(sf)}`;
  return (
    <div className="page">
      <div className="page-head">
        <h1>ترتيب الواجهة</h1>
        <p>رتّب لكل دور قائمته وبطاقاته وأعمدته. الموظف بيعدّل فوقها بـ«ترتيبي». الترتيب شكل بس — ما بيعطي ولا بيسحب صلاحية.</p>
      </div>
      <div className="chips tabs" role="tablist" aria-label="الدور">
        {roles.map((x) => (
          <Link key={x.id} className="chipbtn" role="tab" aria-selected={x.id === role.id} href={q(x.id, surface.surface)}>{x.name}</Link>
        ))}
      </div>
      <div className="chips tabs" role="tablist" aria-label="الشاشة">
        {all.map((x) => (
          <Link key={x.surface} className="chipbtn" role="tab" aria-selected={x.surface === surface.surface} href={q(role.id, x.surface)}>{x.label}</Link>
        ))}
      </div>
      <section className="card">
        <h2>{surface.label} — {role.name}</h2>
        <p className="note">{surface.note}</p>
        <Arranger
          key={`${role.id}:${surface.surface}`}
          entries={entries}
          initial={base ?? { order: [], hidden: [], pinned: [] }}
          withSlots={surface.surface === 'SIDEBAR'}
          save={async (l) => { 'use server'; await saveForRole(role.id, surface.surface, l); }}
          reset={async () => { 'use server'; await clearForRole(role.id, surface.surface); }}
          resetLabel="ارجع للافتراضي"
        />
      </section>
    </div>
  );
}
