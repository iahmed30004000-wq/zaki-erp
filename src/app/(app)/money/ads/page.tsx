import Link from 'next/link';
import { AdsScreen } from '@/components/screens/AdsScreen';
import { adRows, groupByDay, pendingCount, topUpRows } from '@/core/ads/view';
import { requireAnyPermission } from '@/core/auth/guard';
import { db } from '@/core/db';
import { todayOf } from '@/core/rates/rates';
import { approveAction, linkAccountAction, linkCampaignAction, manualSpendAction, rejectAction, topUpAction } from './actions';

// Clarity check. Seen first: the days of spend waiting for a decision, grouped by day with the campaign, its product and the amount, and «اعتمد الكل» (the one filled button) · Behind a tap: the tick-boxes with «اعتمد المحدد», «ارفض» with a reason, «اربط بمنتج» and «اربط بحساب» for a day that is missing one, the other two tabs (شحن الحسابات · المعتمد), «شحن جديد» and «صرف بإيدي».
export default async function AdsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const me = await requireAnyPermission(['ads.approve', 'ads.topup']);
  const sp = await searchParams;
  const tab = sp.tab === 'topups' || sp.tab === 'approved' ? sp.tab : 'pending';
  const [pending, count, topups, approved, today, adWallets, realWallets, items, stores] = await Promise.all([
    tab === 'pending' ? adRows(db, 'PENDING') : Promise.resolve([]),
    pendingCount(db),
    tab === 'topups' ? topUpRows(db) : Promise.resolve([]),
    tab === 'approved' ? adRows(db, 'APPROVED') : Promise.resolve([]),
    todayOf(db),
    db.wallet.findMany({ where: { kind: 'AD_ACCOUNT', isActive: true }, orderBy: { name: 'asc' }, select: { id: true, name: true, currencyCode: true } }),
    db.wallet.findMany({ where: { kind: { not: 'AD_ACCOUNT' }, isActive: true }, orderBy: { name: 'asc' }, select: { id: true, name: true, currencyCode: true } }),
    db.item.findMany({ where: { isActive: true, kind: 'PRODUCT' }, orderBy: { name: 'asc' }, select: { id: true, name: true } }),
    db.storeMirror.findMany({ where: { goneAt: null }, orderBy: { name: 'asc' }, select: { id: true, name: true } }),
  ]);
  const href = (t: string) => `/money/ads${t === 'pending' ? '' : `?tab=${t}`}`;
  const chip = (label: string, t: string) => <Link className="chipbtn" aria-pressed={tab === t} href={href(t)}>{label}</Link>;
  return (
    <div className="page">
      <div className="page-head">
        <h1>الإعلانات</h1>
        <p>الصرف ما بيدخل بأي رقم لحد ما توافق عليه. كل يوم بينسجّل مصروف على منتجه ومتجره وبلده.</p>
      </div>
      <div className="chips tabs" role="group" aria-label="القسم">{chip(`بانتظار الاعتماد (${count})`, 'pending')}{chip('شحن الحسابات', 'topups')}{chip('المعتمد', 'approved')}</div>
      <AdsScreen
        tab={tab}
        days={groupByDay(pending)}
        approved={groupByDay(approved)}
        topups={topups}
        today={today}
        canApprove={me.permissions.has('ads.approve')}
        canTopUp={me.permissions.has('ads.topup')}
        adWallets={adWallets.map((w) => ({ id: w.id, label: `${w.name} (${w.currencyCode})`, currencyCode: w.currencyCode }))}
        realWallets={realWallets.map((w) => ({ id: w.id, label: `${w.name} (${w.currencyCode})`, currencyCode: w.currencyCode }))}
        items={items.map((i) => ({ id: i.id, label: i.name }))}
        stores={stores.map((s) => ({ id: s.id, label: s.name }))}
        actions={{ topUp: topUpAction, approve: approveAction, reject: rejectAction, linkCampaign: linkCampaignAction, linkAccount: linkAccountAction, manual: manualSpendAction }}
      />
    </div>
  );
}
