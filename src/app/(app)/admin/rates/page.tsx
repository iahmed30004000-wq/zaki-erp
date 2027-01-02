import Link from 'next/link';
import { after } from 'next/server';
import { AddCurrencyButton, ProviderButton, RateEditButton } from '@/components/screens/RateEditors';
import { DataTable, EmptyState } from '@/components/ui/DataTable';
import { requirePermission } from '@/core/auth/guard';
import { db } from '@/core/db';
import { baseCurrency, rateHistory, rateRows, todayOf } from '@/core/rates/rates';
import { refreshRates } from '@/core/rates/refresh-job';
import { getSetting, secretStatus } from '@/core/settings/settings';
import { addCurrency, refreshNow, saveAutoRating, saveCarry, saveProvider, setRate } from './actions';

// Clarity check. Seen first: سعر كل عملة اليوم · Behind a tap: الأيام اللي فاتت، وكتابة سعر يدوي، ورابط المصدر.
export default async function RatesPage() {
  const me = await requirePermission('rates.view');
  const canEdit = me.permissions.has('rates.manage');
  const canRules = me.permissions.has('accounting.manage');
  const [day, base] = await Promise.all([todayOf(db), baseCurrency(db)]);
  // Once a day, the first person to open this screen starts the fetch; it answers nothing and never blocks the page.
  after(async () => {
    await refreshRates(db, { userId: null });
  });
  const rows = await rateRows(db, day);
  const histories = new Map(await Promise.all(rows.filter((r) => r.code !== base).map(async (r) => [r.code, await rateHistory(db, r.code, 15)] as const)));
  const [provider, lastError, autoRating, carryOn, carryDays, weekend, holidays] = await Promise.all([secretStatus(db, 'rates.providerUrl'), getSetting(db, 'rates.lastError'), getSetting(db, 'rates.rateWaitingByAuto'), getSetting(db, 'rates.carryLastKnown'), getSetting(db, 'rates.carryMaxDays'), getSetting(db, 'rates.weekendDays'), getSetting(db, 'rates.holidays')]);
  return (
    <div className="page">
      <div className="page-head">
        <h1>أسعار الصرف</h1>
        <p>
          كم بتسوى وحدة من كل عملة بـ<bdi dir="ltr">{base}</bdi> (عملة الأساس). السعر بيتثبّت على القيد وقت ما بينكتب.
        </p>
      </div>
      {(canEdit || canRules) && (
        <div className="page-act">
          {canEdit && <AddCurrencyButton add={addCurrency} primary />}
          {canRules && <Link className="btn" href="/admin/accounting">قواعد الحساب</Link>}
          {canEdit && <ProviderButton hint={provider.hint} save={saveProvider} refresh={refreshNow} lastError={lastError} autoRating={autoRating} saveAuto={saveAutoRating} carry={{ on: carryOn, days: carryDays, weekend, holidays }} saveCarry={saveCarry} />}
        </div>
      )}
      <section aria-label="الأسعار">
        <DataTable
          columns={[
            { id: 'code', label: 'العملة', phone: 'title', render: (r) => <b dir="ltr">{r.code}</b> },
            {
              id: 'rate',
              label: 'السعر',
              render: (r) =>
                r.today ? <span dir="ltr">{r.today.rate}</span> : r.earlier ? <span dir="ltr">{r.earlier.rate}</span> : <span className="note">—</span>,
            },
            {
              id: 'state',
              label: 'الحالة',
              render: (r) => {
                if (r.today?.kind === 'FIXED') return <span className="chip">ثابت</span>;
                if (r.today?.held) return <span className="chip chip-ok">ماشي من <bdi dir="ltr">{r.today.from}</bdi></span>;
                if (r.today?.kind === 'CARRIED') return <span className="chip chip-warn">سعر قديم{r.today.from ? <> من <bdi dir="ltr">{r.today.from}</bdi></> : null}</span>;
                if (r.today) return <span className={r.today.kind === 'MANUAL' ? 'chip chip-ok' : 'chip'}>{r.today.kind === 'MANUAL' ? 'يدوي' : 'تلقائي'}</span>;
                if (r.earlier) return <span className="chip chip-warn">{r.stale ? 'سعر قديم' : 'سعر أمس'}</span>;
                return <span className="chip chip-bad">{r.manualOnly ? 'اكتبه بإيدك' : 'ما في سعر لليوم'}</span>;
              },
            },
            {
              id: 'edit',
              label: 'تعديل',
              render: (r) =>
                r.code === base || !canEdit ? null : (
                  <RateEditButton
                    code={r.code}
                    day={day}
                    current={r.today && r.today.kind !== 'FIXED' ? r.today.rate : r.earlier?.rate ?? ''}
                    label={r.today ? 'عدّل سعر اليوم' : 'اكتب السعر'}
                    hold={r.hold}
                    history={histories.get(r.code) ?? []}
                    save={setRate}
                  />
                ),
            },
          ]}
          rows={rows}
          rowKey={(r) => r.code}
          empty={<EmptyState title="ما في عملات" sentence="أضف أول عملة." />}
        />
      </section>
    </div>
  );
}
