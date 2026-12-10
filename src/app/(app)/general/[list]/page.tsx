import { notFound } from 'next/navigation';
import { ListScreen } from '@/components/screens/ListScreen';
import { requirePermission } from '@/core/auth/guard';
import { db } from '@/core/db';
import { viewOf } from '@/core/layout/store';
import { listOf } from '@/core/registry/lists';
import { rowViews } from '@/core/registry/service';
import { getSetting } from '@/core/settings/settings';
import { createListRow, setListActive, updateListRow } from './actions';

// Clarity check. Seen first: the names of the list, one per line (or card), and «جديد» · Behind a tap: the edit sheet, and «وقّفه».
export default async function GeneralListPage({ params }: { params: Promise<{ list: string }> }) {
  const def = listOf((await params).list);
  if (!def) notFound();
  const me = await requirePermission(def.permission);
  const [rows, view, users, timezone] = await Promise.all([
    rowViews(db, def.key),
    viewOf(db, me.id, `general/${def.key}`),
    db.user.findMany({ where: { status: 'ACTIVE' }, select: { id: true, name: true }, orderBy: { name: 'asc' } }),
    getSetting(db, 'timezone'),
  ]);
  const active = rows.filter((r) => r.active).length;
  return (
    <div className="page">
      <div className="page-head">
        <h1>{def.label}</h1>
        <p>{active} شغّال{rows.length > active ? ` و${rows.length - active} موقوف` : ''}. اللي بتوقّفه بيختفي من الاختيارات وبيضل بالسجل.</p>
      </div>
      <ListScreen
        def={def}
        rows={rows}
        canEdit
        initialView={view}
        users={users.map((u) => ({ id: u.id, label: u.name }))}
        defaults={def.key === 'countries' ? { timezone } : {}}
        create={createListRow.bind(null, def.key)}
        update={updateListRow.bind(null, def.key)}
        toggle={setListActive.bind(null, def.key)}
      />
    </div>
  );
}
