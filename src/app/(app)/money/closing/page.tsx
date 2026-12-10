import { ClosingScreen } from '@/components/screens/ClosingScreen';
import { requirePermission } from '@/core/auth/guard';
import { db } from '@/core/db';
import { isDay, todayOf } from '@/core/rates/rates';
import { closingRows } from '@/core/wallets/closing';
import { approveClosingAction, recordClosingAction } from '../wallets/actions';

// Clarity check. Seen first: today's wallets, each with one field «المعدود» · Behind a tap: the book figure and the difference (shown after typing), the explanation (only when there is a difference), the approval by a second person.
export default async function ClosingPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const me = await requirePermission('wallets.view');
  const sp = await searchParams;
  const today = await todayOf(db);
  const asked = typeof sp.day === 'string' && isDay(sp.day) && sp.day <= today ? sp.day : today;
  const rows = await closingRows(db, asked);
  return (
    <div className="page">
      <div className="page-head">
        <h1>الإغلاق اليومي</h1>
        <p>عدّ الفلوس الحقيقية بكل محفظة واكتبها. إذا في فرق بتكتب ليش، وشخص تاني بيوافق.</p>
      </div>
      <form method="get" className="btn-row" role="search" aria-label="اليوم">
        <div className="field"><label htmlFor="cl-day">اليوم</label><input id="cl-day" name="day" type="date" className="input" defaultValue={asked} max={today} /></div>
        <button type="submit" className="btn" style={{ alignSelf: 'end' }}>روح</button>
      </form>
      <ClosingScreen
        rows={rows.map((r) => ({ walletId: r.walletId, walletName: r.walletName, currencyCode: r.currencyCode, book: r.book, closing: r.closing ? { id: r.closing.id, counted: r.closing.counted, difference: r.closing.difference, explanation: r.closing.explanation, recordedById: r.closing.recordedById, approvedById: r.closing.approvedById } : null }))}
        day={asked}
        me={me.id}
        canRecord={me.permissions.has('closing.record')}
        canApprove={me.permissions.has('closing.approve')}
        record={recordClosingAction}
        approve={approveClosingAction}
      />
    </div>
  );
}
