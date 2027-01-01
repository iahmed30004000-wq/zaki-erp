import Link from 'next/link';
import { ReceivablesScreen } from '@/components/screens/ReceivablesScreen';
import { requirePermission } from '@/core/auth/guard';
import { offsetTargets } from '@/core/damage/settle';
import { listReceivables } from '@/core/damage/view';
import { db } from '@/core/db';
import { todayOf } from '@/core/rates/rates';
import { getSetting } from '@/core/settings/settings';
import { offsetAction, payNegativeAction, settleAction } from './actions';

// Clarity check. Seen first: who owes us and how much (a card per claim, the total on top) — no filled button on this screen's list; the one filled button is inside the sheet «استلمت التعويض» (or «سدّ المستحق السالب», paid from a wallet or taken off a next statement) · Behind a tap: «انسدّت» (the closed ones), the filter by who owes (الشحن · موردين · غيرهم), the wallet and the amount that arrived.
export default async function ReceivablesPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const me = await requirePermission('receivables.view');
  const sp = await searchParams;
  const done = sp.tab === 'done';
  const kind = typeof sp.kind === 'string' && ['COURIER', 'SUPPLIER', 'OTHER'].includes(sp.kind) ? sp.kind : '';
  const canSettle = me.permissions.has('receivables.settle');
  const [{ rows, total }, wallets, today] = await Promise.all([
    listReceivables(db, { tab: done ? 'DONE' : 'OPEN', kind: kind || undefined }),
    canSettle ? db.wallet.findMany({ where: { isActive: true }, orderBy: { name: 'asc' }, select: { id: true, name: true, currencyCode: true } }) : Promise.resolve([]),
    todayOf(db),
  ]);
  const base = await getSetting(db, 'baseCurrency');
  // the next statements each amount owed back to a courier can be taken off («اخصمه من كشف جاي»)
  const owedBack = canSettle && !done ? rows.filter((r) => r.kind === 'COURIER_STATEMENT' && r.amount.startsWith('-')) : [];
  const offsets = Object.fromEntries(await Promise.all(owedBack.map(async (r) => [r.id, await offsetTargets(db, r.id)] as const)));
  const href = (t: string, k: string) => `/money/receivables?${new URLSearchParams({ ...(t === 'done' ? { tab: 'done' } : {}), ...(k ? { kind: k } : {}) }).toString()}`;
  const chip = (label: string, k: string) => <Link className="chipbtn" aria-pressed={kind === k} href={href(done ? 'done' : 'open', k)}>{label}</Link>;
  return (
    <div className="page">
      <div className="page-head">
        <h1>المستحقات</h1>
        <p>اللي لسا ما وصلنا: كشوف شركات الشحن، وتعويض قطع ضاعت أو تلفت. أول ما يوصل المبلغ بينسجّل بمحفظة وبينسدّ.</p>
      </div>
      <div className="tools">
        <div className="chips tabs" role="group" aria-label="الحالة">
          <Link className="chipbtn" aria-pressed={!done} href={href('open', kind)}>مفتوحة</Link>
          <Link className="chipbtn" aria-pressed={done} href={href('done', kind)}>انسدّت</Link>
        </div>
        <div className="chips tabs" role="group" aria-label="على مين">{chip('الكل', '')}{chip('مستحق على شركات الشحن', 'COURIER')}{chip('موردين', 'SUPPLIER')}{chip('غيرهم', 'OTHER')}</div>
      </div>
      <ReceivablesScreen rows={rows} total={total} baseCurrency={base.toUpperCase()} done={done} today={today} canSettle={canSettle} wallets={wallets.map((w) => ({ id: w.id, label: `${w.name} (${w.currencyCode})`, currencyCode: w.currencyCode }))} settle={settleAction} payBack={payNegativeAction} offsets={offsets} offset={offsetAction} />
    </div>
  );
}
