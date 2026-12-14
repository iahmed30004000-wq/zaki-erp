import { NeedsRate } from '@/components/ui/NeedsRate';
import type { UnratedNote } from '@/core/ledger/unrated';
import type { AdsRow } from '@/core/analytics/ads';
import { ADS_FORMULA } from '@/core/analytics/ads';
import { type Bucket, type CostOrderRow, type Stale, type ValuationRow, STOCK_FORMULA } from '@/core/analytics/aging';
import { EXPENSES_FORMULA, type LevelRow, type TypeRow } from '@/core/analytics/expenses';
import { PRODUCT_FORMULA, type ProductRow } from '@/core/analytics/product-profit';
import { WASTE_FORMULA, type Waste } from '@/core/analytics/waste';
import { D } from '@/core/money/decimal';
import { Bars, Behind, Finding, Small, fig, ltr } from './AnalyticsFrame';

const Empty = ({ title, text }: { title: string; text: string }) => <div className="empty"><h2>{title}</h2><p>{text}</p></div>;
const neg = (v: string) => v.startsWith('-');

export function ProductsTab({ data }: { data: { rows: ProductRow[]; minSample: number; needsRate: UnratedNote | null } }) {
  return (
    <>
      <NeedsRate note={data.needsRate} />
      <ProductsBody data={data} />
    </>
  );
}
function ProductsBody({ data }: { data: { rows: ProductRow[]; minSample: number } }) {
  const { rows } = data;
  if (rows.length === 0) return <Empty title="ما في أرقام لهالمستوى" text="أول ما ينطابق كشف لمنتج بهالمدة بيظهر ربحه هون." />;
  const best = rows[0]!;
  const worst = rows[rows.length - 1]!;
  const top = rows.slice(0, 8);
  return (
    <>
      <Finding>
        أربح منتج <b>{best.name}</b> بـ {ltr(fig(best.profit))}
        {rows.length > 1 && neg(worst.profit) ? <>، وأخسر منتج <b>{worst.name}</b> بـ {ltr(fig(worst.profit))}</> : null}.
        {best.smallSample ? <> <Small /></> : null}
      </Finding>
      <Bars title="ربح كل منتج" rows={top.map((r) => ({ key: r.itemId, label: r.name, value: r.profit }))} />
      <Behind summary="الجدول والمعادلة" formula={PRODUCT_FORMULA}>
        <div className="order-list" role="list" aria-label="ربح المنتجات">
          {rows.map((r) => (
            <div key={r.itemId} role="listitem" className="order-row">
              <span className="grow">
                <b>{r.name}</b>
                <small className="note">كشوف {ltr(fig(r.income))} − كلفة {ltr(fig(r.cost))} − إعلانات {ltr(fig(r.ads))} − مصاريف {ltr(fig(r.expenses))}</small>
                <small className="note">{r.margin !== null ? <>هامش {ltr(r.margin)}٪ · </> : null}{r.confirmedOrders} طلب مؤكد {r.smallSample ? <Small /> : null}</small>
              </span>
              <span className="side-fig"><b style={neg(r.profit) ? { color: 'var(--sys-danger, #b3261e)' } : undefined}>{ltr(fig(r.profit))}</b></span>
            </div>
          ))}
        </div>
      </Behind>
    </>
  );
}

export function AdsTab({ data }: { data: { rows: AdsRow[]; total: string; minSample: number } }) {
  const { rows } = data;
  if (rows.length === 0) return <Empty title="ما في صرف إعلانات معتمد" text="الصرف اللي بتوافق عليه من «الإعلانات» بيظهر هون لكل منتج." />;
  const priced = rows.filter((r) => r.perConfirmed !== null).sort((a, b) => D(b.perConfirmed!).comparedTo(D(a.perConfirmed!)));
  const dear = priced[0];
  return (
    <>
      <Finding>
        صرفنا {ltr(fig(data.total))} على الإعلانات
        {dear ? <>، وأغلى طلب مؤكد على <b>{dear.name}</b> بـ {ltr(fig(dear.perConfirmed!))}</> : null}.
        {dear?.smallSample ? <> <Small /></> : null}
      </Finding>
      <Bars title="كلفة الطلب المؤكد لكل منتج" rows={priced.slice(0, 8).map((r) => ({ key: r.itemId, label: r.name, value: r.perConfirmed! }))} />
      <Behind summary="الجدول والمعادلة" formula={ADS_FORMULA}>
        <div className="order-list" role="list" aria-label="الإعلانات حسب المنتج">
          {rows.map((r) => (
            <div key={r.itemId} role="listitem" className="order-row">
              <span className="grow">
                <b>{r.name}</b>
                <small className="note">صرف {ltr(fig(r.spend))} · {r.confirmedOrders} مؤكد · {r.deliveredOrders} مسلَّم {r.smallSample ? <Small /> : null}</small>
                <small className="note">الطلب المؤكد {r.perConfirmed ? ltr(fig(r.perConfirmed)) : '—'} · المسلَّم {r.perDelivered ? ltr(fig(r.perDelivered)) : '—'}</small>
              </span>
            </div>
          ))}
        </div>
      </Behind>
    </>
  );
}

export function StockTab({ aging, use }: { aging: { buckets: Bucket[]; stale: Stale[]; total: string; valuation: ValuationRow[]; oldestShare: string | null }; use: { consumption: { itemId: string; name: string; qty: string; value: string }[]; orders: CostOrderRow[] } }) {
  if (aging.buckets.every((b) => b.batches === 0) && use.consumption.length === 0 && use.orders.length === 0) return <Empty title="ما في مخزون لهالمستوى" text="أول ما تستلم دفعة بيظهر عمرها وقيمتها هون." />;
  const last = aging.buckets[aging.buckets.length - 1]!;
  return (
    <>
      <Finding>
        المخزون {ltr(fig(aging.total))}
        {aging.oldestShare !== null && last.batches > 0 ? <>، منه {ltr(fig(last.value))} ({ltr(aging.oldestShare)}٪) عمره {last.label}</> : <>، وما في دفعة عمرها بالشريحة الأخيرة</>}.
      </Finding>
      <Bars title="قيمة كل شريحة عمر" rows={aging.buckets.map((b) => ({ key: b.key, label: b.label, value: b.value }))} />
      <Behind summary="الجداول والمعادلة" formula={STOCK_FORMULA}>
        <h3>أقدم الدفعات (الراكد)</h3>
        {aging.stale.length === 0 ? <p className="note">ما في دفعات.</p> : (
          <div className="order-list" role="list" aria-label="أقدم الدفعات">
            {aging.stale.map((s) => (
              <div key={s.batchId} role="listitem" className="order-row">
                <span className="grow"><b>{s.item}</b><small className="note">{s.warehouse} · {ltr(s.number)} · {s.ageDays} يوم · {ltr(fig(s.qty))} قطعة</small></span>
                <span className="side-fig"><b>{ltr(fig(s.value))}</b></span>
              </div>
            ))}
          </div>
        )}
        <h3>تقييم المخزون</h3>
        <div className="order-list" role="list" aria-label="تقييم المخزون">
          {aging.valuation.map((v) => (
            <div key={v.itemId} role="listitem" className="order-row">
              <span className="grow"><b>{v.name}</b><small className="note">{ltr(fig(v.qty))} قطعة{v.unitCost ? <> · القطعة {ltr(fig(v.unitCost))} (القيمة ÷ الكمية)</> : null}</small></span>
              <span className="side-fig"><b>{ltr(fig(v.value))}</b></span>
            </div>
          ))}
        </div>
        <h3>الاستهلاك بالمدة</h3>
        {use.consumption.length === 0 ? <p className="note">ما انسحبت مواد بهالمدة.</p> : (
          <div className="order-list" role="list" aria-label="الاستهلاك">
            {use.consumption.map((c) => (
              <div key={c.itemId} role="listitem" className="order-row">
                <span className="grow"><b>{c.name}</b><small className="note">{ltr(fig(c.qty))} وحدة</small></span>
                <span className="side-fig"><b>{ltr(fig(c.value))}</b></span>
              </div>
            ))}
          </div>
        )}
        <h3>كلفة أوامر التجميع</h3>
        {use.orders.length === 0 ? <p className="note">ما في أوامر بهالمدة.</p> : (
          <div className="order-list" role="list" aria-label="كلفة الأوامر">
            {use.orders.map((o) => (
              <div key={o.id} role="listitem" className="order-row">
                <span className="grow"><b>{o.product}</b><small className="note">{ltr(o.number)}{o.produced ? <> · طلع {ltr(fig(o.produced))}</> : null}{o.unitCost ? <> · القطعة {ltr(fig(o.unitCost))}</> : null}{o.incomplete ? ' · كلفة ناقصة' : ''}</small></span>
                <span className="side-fig"><b>{ltr(fig(o.cost))}</b></span>
              </div>
            ))}
          </div>
        )}
      </Behind>
    </>
  );
}

export function WasteTab({ data }: { data: Waste }) {
  if (data.total.count === 0) return <Empty title="ما في إتلاف معتمد" text="الإتلاف اللي بتعتمده بيظهر هون حسب السبب والمخزن." />;
  const top = data.byReason[0];
  return (
    <>
      <Finding>
        خسارة الهدر {ltr(fig(data.total.loss))}
        {top && !D0(top.loss) ? <>، أكبر سبب <b>{top.name}</b> بـ {ltr(fig(top.loss))}</> : null}
        {!D0(data.total.compensated) ? <>. اتعوّض منها {ltr(fig(data.total.compensated))}</> : null}.
      </Finding>
      <Bars title="الخسارة حسب السبب" rows={data.byReason.map((r) => ({ key: r.key, label: r.name, value: r.loss }))} />
      <Behind summary="الجداول والمعادلة" formula={WASTE_FORMULA}>
        <h3>حسب السبب</h3>
        <WasteList label="حسب السبب" rows={data.byReason} />
        <h3>حسب المخزن</h3>
        <WasteList label="حسب المخزن" rows={data.byWarehouse} />
        {!D0(data.total.other) && <p className="note">غير الخسارة والتعويض (مصروف، بيع برا، سحب شريك): {ltr(fig(data.total.other))}</p>}
      </Behind>
    </>
  );
}
const D0 = (v: string) => /^-?0(\.0+)?$/.test(v);

function WasteList({ label, rows }: { label: string; rows: Waste['byReason'] }) {
  return (
    <div className="order-list" role="list" aria-label={label}>
      {rows.map((r) => (
        <div key={r.key} role="listitem" className="order-row">
          <span className="grow"><b>{r.name}</b><small className="note">{r.count} أمر{!D0(r.compensated) ? <> · معوَّض {ltr(fig(r.compensated))}</> : null}</small></span>
          <span className="side-fig"><b>{ltr(fig(r.loss))}</b></span>
        </div>
      ))}
    </div>
  );
}

export function ExpensesTab({ data }: { data: { total: string; byType: TypeRow[]; byLevel: LevelRow[]; needsRate: UnratedNote | null } }) {
  return (
    <>
      <NeedsRate note={data.needsRate} />
      <ExpensesBody data={data} />
    </>
  );
}
function ExpensesBody({ data }: { data: { total: string; byType: TypeRow[]; byLevel: LevelRow[] } }) {
  if (data.byType.length === 0) return <Empty title="ما في مصاريف بهالمدة" text="المصاريف اللي بتنكتب بتظهر هون حسب النوع والمستوى." />;
  const top = data.byType[0]!;
  return (
    <>
      <Finding>
        المصاريف {ltr(fig(data.total))}، أكبر نوع <b>{top.name}</b>{top.share ? <> ({ltr(top.share)}٪)</> : null}.
      </Finding>
      <Bars title="المصاريف حسب النوع" rows={data.byType.slice(0, 8).map((t) => ({ key: t.typeId, label: t.name, value: t.amount }))} />
      <Behind summary="الجداول والمعادلة" formula={EXPENSES_FORMULA}>
        <h3>حسب النوع</h3>
        <div className="order-list" role="list" aria-label="المصاريف حسب النوع">
          {data.byType.map((t) => (
            <div key={t.typeId} role="listitem" className="order-row">
              <span className="grow"><b>{t.name}</b><small className="note">{t.group} · {t.count} مصروف{t.share ? <> · {ltr(t.share)}٪</> : null}</small></span>
              <span className="side-fig"><b>{ltr(fig(t.amount))}</b></span>
            </div>
          ))}
        </div>
        <h3>حسب المستوى</h3>
        <div className="order-list" role="list" aria-label="المصاريف حسب المستوى">
          {data.byLevel.map((l) => (
            <div key={l.level} role="listitem" className="order-row">
              <span className="grow"><b>{l.label}</b><small className="note">{l.count} مصروف</small></span>
              <span className="side-fig"><b>{ltr(fig(l.amount))}</b></span>
            </div>
          ))}
        </div>
      </Behind>
    </>
  );
}
