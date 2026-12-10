import { TransfersScreen } from '@/components/screens/TransfersScreen';
import { requirePermission } from '@/core/auth/guard';
import { db } from '@/core/db';
import { isDay, todayOf } from '@/core/rates/rates';
import { listTransfers } from '@/core/wallets/transfers';
import { createTransferAction, reverseTransferAction } from '../wallets/actions';

// Clarity check. Seen first: the transfers, one line each (number, from → to, the amount out) and «تحويل جديد» · Behind a tap: «تفاصيل» (the amount in, the rate, the commission), «عكس», the filters.
export default async function TransfersPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const me = await requirePermission('wallets.view');
  const sp = await searchParams;
  const one = (k: string) => (typeof sp[k] === 'string' ? (sp[k] as string) : '');
  const day = (k: string) => (isDay(one(k)) ? one(k) : '');
  const filters = { walletId: one('wallet'), from: day('from'), to: day('to') };
  const [rows, wallets, today] = await Promise.all([
    listTransfers(db, { walletId: filters.walletId || undefined, from: filters.from || undefined, to: filters.to || undefined }),
    db.wallet.findMany({ where: { isActive: true }, orderBy: { name: 'asc' }, select: { id: true, name: true, currencyCode: true } }),
    todayOf(db),
  ]);
  return (
    <div className="page">
      <div className="page-head">
        <h1>التحويلات</h1>
        <p>تحويل فلوس بين محفظتين. بتكتب المبلغ الطالع، وبعدها السعر أو المبلغ الواصل.</p>
      </div>
      <TransfersScreen
        rows={rows}
        wallets={wallets.map((w) => ({ id: w.id, label: w.name, currencyCode: w.currencyCode }))}
        today={today}
        filters={filters}
        canMake={me.permissions.has('wallets.transfer')}
        create={createTransferAction}
        reverse={reverseTransferAction}
      />
    </div>
  );
}
