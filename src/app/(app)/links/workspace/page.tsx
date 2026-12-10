import { WorkspaceSettings } from '@/components/screens/WorkspaceSettings';
import { requirePermission } from '@/core/auth/guard';
import { db } from '@/core/db';
import { boardsOf } from '@/core/links/workspace/tasks';
import { getSetting } from '@/core/settings/settings';
import { saveAlertAction, saveWorkspaceAction } from './actions';

// Clarity check. Seen first: four switches, each off until the owner turns it on · Behind a tap: the board of each warehouse, the topic of the cards, the box → wallet map, the days, and the alert level of each item.
export default async function WorkspaceLinkPage() {
  await requirePermission('links.manage');
  const [warehouses, boards, items, alerts, wallets, s] = await Promise.all([
    db.warehouse.findMany({ where: { isActive: true }, orderBy: { name: 'asc' }, select: { id: true, name: true } }),
    boardsOf(db),
    db.item.findMany({ where: { isActive: true, isTest: false }, orderBy: { name: 'asc' }, select: { id: true, name: true } }),
    db.itemAlert.findMany(),
    db.wallet.findMany({ where: { isActive: true }, orderBy: { name: 'asc' }, select: { name: true, currencyCode: true } }),
    Promise.all([getSetting(db, 'workspace.tasksOn'), getSetting(db, 'workspace.cardsOn'), getSetting(db, 'workspace.approvalsOn'), getSetting(db, 'restock.on'), getSetting(db, 'workspace.cardsTopic'), getSetting(db, 'workspace.boxWallets'), getSetting(db, 'workspace.countEveryDays'), getSetting(db, 'restock.leadDays')]),
  ]);
  const [tasksOn, cardsOn, approvalsOn, restockOn, topic, boxWallets, countEveryDays, leadDays] = s;
  return (
    <div className="page">
      <div className="page-head">
        <h1>مدير المهمات</h1>
        <p>شو بتعمل الإدارة العامة مع مدير المهمات. كل شي مطفي لحد ما تشغّله بإيدك.</p>
      </div>
      <WorkspaceSettings
        values={{ tasksOn, cardsOn, approvalsOn, restockOn, topic, boxWallets, countEveryDays, leadDays }}
        warehouses={warehouses}
        boards={boards}
        items={items}
        alerts={alerts.map((a) => ({ itemId: a.itemId, name: items.find((i) => i.id === a.itemId)?.name ?? '—', level: a.level.toString() }))}
        wallets={wallets.map((w) => w.name)}
        save={saveWorkspaceAction}
        saveAlert={saveAlertAction}
      />
    </div>
  );
}
