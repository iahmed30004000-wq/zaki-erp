import Link from 'next/link';
import { DamageScreen } from '@/components/screens/DamageScreen';
import { requireAnyPermission } from '@/core/auth/guard';
import { listDamage } from '@/core/damage/view';
import { db } from '@/core/db';
import { approveAction, rejectAction } from './actions';

// Clarity check. Seen first: what waits for a decision (the item, the pieces, the reason, who asked; the value only with the cost key) and the one filled button «بلّغ عن إتلاف» · Behind a tap: a card's sheet (شو صار؟ · على مين التعويض · الشريك · المحفظة والمبلغ · ملاحظة), «القديمة» (معتمد · مرفوض).
export default async function DamagePage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const me = await requireAnyPermission(['damage.request', 'damage.approve']);
  const sp = await searchParams;
  const old = sp.tab === 'old';
  const canApprove = me.permissions.has('damage.approve');
  const [rows, expenseTypes, partners, wallets] = await Promise.all([
    listDamage(db, { tab: old ? 'done' : 'pending', canSeeValue: me.permissions.has('costs.view'), userId: me.id }),
    canApprove && !old ? db.expenseType.findMany({ where: { isActive: true }, orderBy: [{ group: 'asc' }, { name: 'asc' }], select: { id: true, name: true } }) : Promise.resolve([]),
    canApprove && !old ? db.partner.findMany({ where: { isActive: true }, orderBy: { sortOrder: 'asc' }, select: { id: true, name: true } }) : Promise.resolve([]),
    canApprove && !old ? db.wallet.findMany({ where: { isActive: true }, orderBy: { name: 'asc' }, select: { id: true, name: true, currencyCode: true } }) : Promise.resolve([]),
  ]);
  const tab = (href: string, label: string, on: boolean) => <Link className="chipbtn" aria-pressed={on} href={href}>{label}</Link>;
  return (
    <div className="page">
      <div className="page-head">
        <h1>الإتلاف</h1>
        <p>أي قطعة طلعت من المخزون بغير بيع بتنكتب هون، وشخص ثاني بيعتمدها. لحد ما تنعتمد القطع محجوزة.</p>
      </div>
      {me.permissions.has('damage.request') && <div className="page-act"><Link className="btn btn-primary" href="/stock/damage/new">بلّغ عن إتلاف</Link></div>}
      <div className="chips tabs" role="group" aria-label="الحالة">{tab('/stock/damage', 'بانتظار الاعتماد', !old)}{tab('/stock/damage?tab=old', 'القديمة', old)}</div>
      <DamageScreen
        rows={rows}
        old={old}
        canApprove={canApprove}
        expenseTypes={expenseTypes.map((t) => ({ id: t.id, label: t.name }))}
        partners={partners.map((p) => ({ id: p.id, label: p.name }))}
        wallets={wallets.map((w) => ({ id: w.id, label: `${w.name} (${w.currencyCode})` }))}
        approve={approveAction}
        reject={rejectAction}
      />
    </div>
  );
}
