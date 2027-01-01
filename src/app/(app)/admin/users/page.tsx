import { EditUserButton, NewUserButton, ScopeButton } from '@/components/screens/UserEditor';
import { DataTable, EmptyState } from '@/components/ui/DataTable';
import { requirePermission } from '@/core/auth/guard';
import { db } from '@/core/db';
import { applyLayout } from '@/core/layout/arrangement';
import { USERS_COLUMNS } from '@/core/layout/registry';
import { effectiveLayout } from '@/core/layout/store';
import { createUser, saveScopeAction, setUserPassword, updateUser } from './actions';

// Clarity check. Seen first: عدد المستخدمين وزر «مستخدم جديد» · Behind a tap: تعديل الدور والحالة وكلمة المرور (لوح).
export default async function UsersPage() {
  const me = await requirePermission('users.manage');
  const [users, roles, layout, countries, warehouses, scopes] = await Promise.all([
    db.user.findMany({ include: { role: true }, orderBy: { createdAt: 'asc' } }),
    db.role.findMany({ orderBy: { name: 'asc' } }),
    effectiveLayout(db, me, 'TABLE:users'),
    db.country.findMany({ orderBy: { name: 'asc' }, select: { id: true, name: true } }),
    db.warehouse.findMany({ where: { isActive: true }, orderBy: { name: 'asc' }, select: { id: true, name: true } }),
    db.userScope.findMany({ select: { userId: true, countryId: true, warehouseId: true } }),
  ]);
  const scopeOf = (id: string) => ({ countryIds: scopes.filter((s) => s.userId === id && s.countryId).map((s) => s.countryId as string), warehouseIds: scopes.filter((s) => s.userId === id && s.warehouseId).map((s) => s.warehouseId as string) });
  const roleOpts = roles.map((r) => ({ id: r.id, name: r.name }));
  const cols = applyLayout(USERS_COLUMNS, layout).map((c) => c.id);
  const hidden = USERS_COLUMNS.filter((c) => !cols.includes(c.id)).map((c) => c.id);
  const create = createUser;
  return (
    <div className="page">
      <div className="page-head">
        <h1>المستخدمين</h1>
        <p>{users.length} مستخدم. كل واحد إله دور، والدور بيحدد شو بيشوف وشو بيعمل.</p>
      </div>
      <div className="page-act"><NewUserButton roles={roleOpts} create={create} primary /></div>
      <section aria-label="المستخدمين">
        <DataTable
          columns={[
            { id: 'name', label: 'الاسم', phone: 'title', render: (u) => <b>{u.name}</b> },
            { id: 'email', label: 'الإيميل', phone: 'hide', render: (u) => <span dir="ltr">{u.email}</span> },
            { id: 'role', label: 'الدور', render: (u) => u.role.name },
            { id: 'status', label: 'الحالة', render: (u) => <span className={u.status === 'ACTIVE' ? 'chip chip-ok' : 'chip chip-bad'}>{u.status === 'ACTIVE' ? 'شغّال' : 'موقوف'}</span> },
            {
              id: 'edit',
              label: 'تعديل',
              // one column for both buttons: the table draws five, and as a sixth column «عدّل» was never drawn
              render: (u) => (
                <span className="inline-sm">
                  <EditUserButton
                    user={{ id: u.id, name: u.name, email: u.email, roleId: u.roleId, status: u.status }}
                    roles={roleOpts}
                    update={updateUser.bind(null, u.id)}
                    setPassword={setUserPassword.bind(null, u.id)}
                  />
                  <ScopeButton choices={{ countries, warehouses }} current={scopeOf(u.id)} save={saveScopeAction.bind(null, u.id)} />
                </span>
              ),
            },
          ]}
          rows={users}
          rowKey={(u) => u.id}
          hidden={hidden}
          order={cols}
          empty={<EmptyState title="ما في مستخدمين" sentence="أضف أول واحد من فريقك." />}
        />
      </section>
    </div>
  );
}
