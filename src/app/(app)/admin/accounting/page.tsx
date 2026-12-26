import { AccountingSwitches } from '@/components/screens/AccountingSwitches';
import { requirePermission } from '@/core/auth/guard';
import { db } from '@/core/db';
import { ACCOUNTING_SWITCHES } from '@/core/settings/accounting-switches';
import { getSetting } from '@/core/settings/settings';
import { saveSwitchAction } from './actions';

// Clarity check. Seen first: كل قاعدة بعنوانها وإذا شغّالة أو لا · Behind a tap: المثال بالأرقام (شو بينكتب هلق وشو بينكتب لو شغّلتها) ومفتاح التشغيل.
export default async function AccountingPage() {
  await requirePermission('accounting.manage');
  const keys = ACCOUNTING_SWITCHES.flatMap((s) => (s.number ? [s.key, s.number.key] : [s.key]));
  const values = await Promise.all(keys.map(async (k) => [k, await getSetting(db, k)] as const));
  return (
    <div className="page">
      <div className="page-head">
        <h1>قواعد الحساب</h1>
        <p>كل قاعدة هون مطفية، والقاعدة القديمة هي الشغّالة. شوف المثال بالأرقام وبعدها قرّر.</p>
      </div>
      <AccountingSwitches items={ACCOUNTING_SWITCHES} values={Object.fromEntries(values)} save={saveSwitchAction} />
    </div>
  );
}
