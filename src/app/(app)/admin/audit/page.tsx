import { DataTable, EmptyState } from '@/components/ui/DataTable';
import { requirePermission } from '@/core/auth/guard';
import { db } from '@/core/db';
import { applyLayout } from '@/core/layout/arrangement';
import { AUDIT_COLUMNS } from '@/core/layout/registry';
import { effectiveLayout } from '@/core/layout/store';

const PAGE = 50;

// Clarity check. Seen first: آخر ما صار بالنظام، مين وشو · Behind a tap: التفاصيل (قبل وبعد) — بتنفتح من السطر لما تنضاف بخطوة لاحقة.
export default async function AuditPage() {
  const me = await requirePermission('audit.view');
  const [rows, layout] = await Promise.all([
    db.auditLog.findMany({ orderBy: { at: 'desc' }, take: PAGE }),
    effectiveLayout(db, me, 'TABLE:audit'),
  ]);
  const users = await db.user.findMany({ where: { id: { in: rows.map((x) => x.userId).filter((x): x is string => !!x) } }, select: { id: true, name: true } });
  const who = new Map(users.map((u) => [u.id, u.name]));
  const cols = applyLayout(AUDIT_COLUMNS, layout).map((c) => c.id);
  const hidden = AUDIT_COLUMNS.filter((c) => !cols.includes(c.id)).map((c) => c.id);
  return (
    <div className="page">
      <div className="page-head">
        <h1>سجل التدقيق</h1>
        <p>كل تغيير مهم بيتسجّل هون وما بيتعدّل ولا بينحذف. بنعرض آخر {PAGE}.</p>
      </div>
      <section aria-label="السجل">
        <DataTable
          columns={[
            { id: 'at', label: 'الوقت', phone: 'hide', render: (a) => <span dir="ltr">{a.at.toISOString().slice(0, 16).replace('T', ' ')}</span> },
            { id: 'who', label: 'مين', phone: 'title', render: (a) => (a.userId ? who.get(a.userId) ?? '—' : 'النظام') },
            { id: 'action', label: 'شو صار', render: (a) => <span dir="ltr">{a.action}</span> },
            { id: 'entity', label: 'على شو', phone: 'hide', render: (a) => <span dir="ltr">{a.entity}</span> },
          ]}
          rows={rows}
          rowKey={(a) => a.id}
          hidden={hidden}
          order={cols}
          empty={<EmptyState title="السجل فاضي" sentence="أول تغيير بتعمله رح يطلع هون." />}
        />
      </section>
    </div>
  );
}
