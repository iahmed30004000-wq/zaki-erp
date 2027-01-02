import Link from 'next/link';
import { NameSheetButton, RoleKeys } from '@/components/screens/RolesEditor';
import { requirePermission } from '@/core/auth/guard';
import { db } from '@/core/db';
import { copyRoleAction, createRole, resetRole, saveRole } from './actions';

// Clarity check. Seen first: الأدوار والدور المختار بصلاحياته مجمّعة حسب المجال وزر «احفظ» · Behind a tap: «دور جديد» و«نسخ» (لوح باسم).
export default async function RolesPage({ searchParams }: { searchParams: Promise<{ r?: string }> }) {
  await requirePermission('roles.manage');
  const { r } = await searchParams;
  const roles = await db.role.findMany({ include: { permissions: true, _count: { select: { users: true } } }, orderBy: [{ isSystem: 'desc' }, { createdAt: 'asc' }, { name: 'asc' }] });
  const role = roles.find((x) => x.id === r) ?? roles[0];
  return (
    <div className="page">
      <div className="page-head">
        <h1>الأدوار والصلاحيات</h1>
        <p>الدور هو مجموعة صلاحيات. كل مستخدم إله دور واحد.</p>
      </div>
      <div className="page-act">
        <NameSheetButton label="دور جديد" title="دور جديد" action={createRole} />
        {role && <NameSheetButton label="نسخ" title={`نسخ «${role.name}»`} action={copyRoleAction.bind(null, role.id)} />}
      </div>
      <div className="chips tabs" role="tablist" aria-label="الأدوار">
        {roles.map((x) => (
          <Link key={x.id} className="chipbtn" role="tab" aria-selected={x.id === role?.id} href={`/admin/roles?r=${x.id}`}>
            {x.name}{x._count.users > 0 ? ` · ${x._count.users}` : ''}
          </Link>
        ))}
      </div>
      {role && (
        <section className="card">
          <h2>{role.name}</h2>
          <RoleKeys
            key={role.id}
            role={{ id: role.id, name: role.name, isSystem: role.isSystem }}
            held={role.permissions.map((p) => p.permission)}
            locked={role.systemCode === 'owner'}
            canReset={role.isSystem && role.systemCode !== 'owner'}
            save={saveRole.bind(null, role.id)}
            reset={resetRole.bind(null, role.id)}
          />
        </section>
      )}
    </div>
  );
}
