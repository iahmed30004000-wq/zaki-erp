import Link from 'next/link';
import { ThemePicker } from '@/components/screens/ThemePicker';
import { requireUser } from '@/core/auth/guard';
import { db } from '@/core/db';
import { themeFor } from '@/core/layout/theme';
import { chooseMyTheme, chooseRoleTheme } from './actions';

// Clarity check. Seen first: الثيمات الخمسة عشر وعلامة على اللي مستعمله · Behind a tap: ثيم افتراضي لكل دور (للمالك).
export default async function ThemesPage({ searchParams }: { searchParams: Promise<{ r?: string }> }) {
  const user = await requireUser();
  const mine = await themeFor(db, user);
  const canRole = user.permissions.has('layout.manage');
  const roles = canRole ? await db.role.findMany({ orderBy: [{ isSystem: 'desc' }, { createdAt: 'asc' }, { name: 'asc' }] }) : [];
  const { r } = await searchParams;
  const role = roles.find((x) => x.id === r) ?? roles[0];
  return (
    <div className="page">
      <div className="page-head">
        <h1>الثيمات</h1>
        <p>اختار الشكل اللي بيريّح عينك. «تلقائي» بيتبع جهازك: غامق بالليل وفاتح بالنهار.</p>
      </div>
      <section className="card">
        <h2>ثيمي</h2>
        <ThemePicker current={mine} onPick={chooseMyTheme} />
      </section>
      {canRole && role && (
        <section className="card">
          <h2>الثيم الافتراضي للدور</h2>
          <p className="note">بيبلّش فيه أي حدا من هالدور ما اختار ثيم لحاله.</p>
          <div className="chips" role="tablist" aria-label="الدور">
            {roles.map((x) => (
              <Link key={x.id} className="chipbtn" role="tab" aria-selected={x.id === role.id} href={`/admin/themes?r=${x.id}`}>{x.name}</Link>
            ))}
          </div>
          <ThemePicker
            key={role.id}
            current={role.defaultTheme}
            onPick={chooseRoleTheme.bind(null, role.id)}
            onClear={chooseRoleTheme.bind(null, role.id, null)}
            clearLabel="بلا ثيم افتراضي"
          />
        </section>
      )}
    </div>
  );
}
