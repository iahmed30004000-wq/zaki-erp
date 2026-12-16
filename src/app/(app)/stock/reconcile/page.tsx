import { ReconcileScreen } from '@/components/screens/ReconcileScreen';
import { requirePermission } from '@/core/auth/guard';
import { db } from '@/core/db';
import { reconView } from '@/core/stock/reconcile';
import { getSetting } from '@/core/settings/settings';
import { checkAction, closeAction, saveAlertAction } from './actions';

// Clarity check. Seen first: one sentence («كل شي مطابق» or how many differ), when it was last checked, and the one filled button «افحص هلق» · Behind a tap: the differences one by one (what the ERP says, what the shop's counter says, «سكّر الفرق» with a written reason), the documents waiting for the counter, the shipped lots waiting for a batch.
export default async function ReconcilePage() {
  await requirePermission('links.manage');
  const [view, alertOn, alertMinQty] = await Promise.all([reconView(db), getSetting(db, 'reconcile.alertOn'), getSetting(db, 'reconcile.alertMinQty')]);
  return (
    <div className="page">
      <div className="page-head">
        <h1>مطابقة المخزون</h1>
        <p>بنقارن اللي عندنا باللي عند عدّاد المتجر. ما بنصلّح شي لحاله: الفرق بينسكّر بجرد أو بجملة تشرح ليش.</p>
      </div>
      <ReconcileScreen view={view} check={checkAction} close={closeAction} alertOn={alertOn} alertMinQty={alertMinQty} saveAlert={saveAlertAction} />
    </div>
  );
}
