import { DraftsScreen } from '@/components/screens/DraftsScreen';
import { requirePermission } from '@/core/auth/guard';
import { db } from '@/core/db';
import { loadTree } from '@/core/expenses/tree';
import { openDrafts, purposeLabel } from '@/core/links/workspace/approved-request';
import { baseCurrency, todayOf } from '@/core/rates/rates';
import { dismissDraftAction, previewDraftAction, saveDraftAction } from './actions';

// Clarity check. Seen first: each approved request waiting to be registered — what it is for, how much, from which box · Behind a tap: «سجّله مصروف» (pick the type and where it lands) and «تجاهله».
export default async function DraftsPage() {
  await requirePermission('expenses.create');
  const [drafts, wallets, types, tree, today, base] = await Promise.all([
    openDrafts(db),
    db.wallet.findMany({ where: { isActive: true }, orderBy: { name: 'asc' }, select: { id: true, name: true, currencyCode: true } }),
    db.expenseType.findMany({ where: { isActive: true }, orderBy: { name: 'asc' }, select: { id: true, defaultLevel: true, defaultSplit: true } }),
    loadTree(db),
    todayOf(db),
    baseCurrency(db),
  ]);
  return (
    <div className="page">
      <div className="page-head">
        <h1>مصاريف بانتظار التسجيل</h1>
        <p>طلبات مصروف اعتمدها مدير المهمات. ما تحرّكت فلوس: المصروف بينحسب بس لما تسجّله إنت.</p>
      </div>
      <DraftsScreen
        rows={drafts.map((d) => ({ id: d.id, purpose: purposeLabel(d.purpose), isExpense: d.purpose === 'expense', box: d.box, currency: d.currencyCode, amount: d.amount, walletId: d.walletId, day: d.decidedAt.toISOString().slice(0, 10) }))}
        wallets={wallets.map((w) => ({ id: w.id, label: w.name, currencyCode: w.currencyCode }))}
        types={types}
        tree={tree}
        today={today}
        baseCurrency={base}
        save={saveDraftAction}
        dismiss={dismissDraftAction}
        preview={previewDraftAction}
      />
    </div>
  );
}
