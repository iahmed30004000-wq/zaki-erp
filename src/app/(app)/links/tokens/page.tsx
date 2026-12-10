import { TokensScreen } from '@/components/screens/TokensScreen';
import { requirePermission } from '@/core/auth/guard';
import { db } from '@/core/db';
import { DOOR_SCOPES, listTokens } from '@/core/doors/auth';
import { sinceWords } from '@/core/links/words';
import { createTokenAction, revokeTokenAction } from './actions';

// Clarity check. Seen first: the keys by name, the system and the last time each was used · Behind a tap: what a key may read, «إلغاء», and «مفتاح جديد» (shown once, then only its first letters).
export default async function TokensPage() {
  const me = await requirePermission('links.manage');
  const now = new Date();
  const tokens = await listTokens(db);
  const systems = await db.systemLink.findMany({ orderBy: { sortOrder: 'asc' }, select: { code: true, name: true } });
  return (
    <div className="page">
      <div className="page-head">
        <h1>رموز الأنظمة</h1>
        <p>مفاتيح بتخلّي نظام ثاني يقرا من الإدارة العامة. المفتاح بينعرض مرة وحدة بس وقت ما تعمله، وبعدها بيضل مخفي.</p>
      </div>
      <TokensScreen
        rows={tokens.map((t) => ({ id: t.id, name: t.name, system: systems.find((s) => s.code === t.system)?.name ?? t.system, prefix: t.prefix, scopes: t.scopes.map((s) => DOOR_SCOPES.find((d) => d.scope === s)?.label ?? s), withCosts: t.withCosts, revoked: t.revoked, lastUsed: t.lastUsedAt ? sinceWords(now.getTime() - t.lastUsedAt.getTime()) : null }))}
        scopes={DOOR_SCOPES.map((s) => ({ scope: s.scope, label: s.label, money: s.money }))}
        systems={systems.map((s) => ({ code: s.code, name: s.name }))}
        canCosts={me.permissions.has('costs.view')}
        create={createTokenAction}
        revoke={revokeTokenAction}
      />
    </div>
  );
}
