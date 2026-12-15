import { ExpensesScreen } from '@/components/screens/ExpensesScreen';
import { requirePermission } from '@/core/auth/guard';
import { db } from '@/core/db';
import { loadTree } from '@/core/expenses/tree';
import { listExpenses, nodeCostRows, waitingExpenseCount } from '@/core/expenses/expenses';
import { baseCurrency, isDay, todayOf } from '@/core/rates/rates';
import { createExpenseAction, explainExpenseAction, previewExpenseAction, voidExpenseAction } from './actions';

// Clarity check. Seen first: the expenses, one line each (type, where it was typed, the amount) and «مصروف جديد» · Behind a tap: «تفاصيل» (level, method, commission, note), «كيف انقسم؟», «ألغِ», the filters, and the month's cost per place.
export default async function ExpensesPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const me = await requirePermission('wallets.view');
  const sp = await searchParams;
  const one = (k: string) => (typeof sp[k] === 'string' ? (sp[k] as string) : '');
  const day = (k: string) => (isDay(one(k)) ? one(k) : '');
  const filters = { typeId: one('type'), level: one('level'), walletId: one('wallet'), from: day('from'), to: day('to') };
  const today = await todayOf(db);
  const month = today.slice(0, 7);
  const drafts = me.permissions.has('expenses.create') ? await db.expenseDraft.count({ where: { status: 'OPEN' } }) : 0;
  const [list, costs, waiting, wallets, types, tree, base] = await Promise.all([
    listExpenses(db, { typeId: filters.typeId || undefined, level: filters.level || undefined, walletId: filters.walletId || undefined, from: filters.from || undefined, to: filters.to || undefined }),
    nodeCostRows(db, month),
    waitingExpenseCount(db, month),
    db.wallet.findMany({ where: { isActive: true }, orderBy: { name: 'asc' }, select: { id: true, name: true, currencyCode: true } }),
    db.expenseType.findMany({ where: { isActive: true }, orderBy: { name: 'asc' }, select: { id: true, name: true, defaultLevel: true, defaultSplit: true } }),
    loadTree(db),
    baseCurrency(db),
  ]);
  return (
    <div className="page">
      <div className="page-head">
        <h1>المصاريف</h1>
        <p>المصروف بتكتبه مرة وحدة عند المستوى اللي بخصّه، وبينزل لحاله على اللي تحته.</p>
      </div>
      {drafts > 0 && <a className="btn" href="/money/expenses/drafts">مصاريف بانتظار التسجيل ({drafts})</a>}
      <ExpensesScreen
        rows={list.rows}
        more={list.more}
        monthLabel={month}
        costs={costs}
        waiting={waiting}
        wallets={wallets.map((w) => ({ id: w.id, label: w.name, currencyCode: w.currencyCode }))}
        types={types.map((t) => ({ id: t.id, defaultLevel: t.defaultLevel, defaultSplit: t.defaultSplit }))}
        typeChoices={types.map((t) => ({ id: t.id, label: t.name }))}
        tree={tree}
        today={today}
        baseCurrency={base}
        filters={filters}
        canMake={me.permissions.has('expenses.create')}
        canVoid={me.permissions.has('expenses.void')}
        create={createExpenseAction}
        preview={previewExpenseAction}
        explain={explainExpenseAction}
        voidIt={voidExpenseAction}
      />
    </div>
  );
}
