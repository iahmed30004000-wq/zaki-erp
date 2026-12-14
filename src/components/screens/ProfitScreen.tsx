import Link from 'next/link';
import { Explain } from '@/components/ui/Explain';
import { NeedsRate } from '@/components/ui/NeedsRate';
import { mergeNotes } from '@/core/ledger/unrated';
import { formatDecimalString } from '@/core/money/format';
import { type ByNode, type NodeKind, NODE_LABELS } from '@/core/profit/by-node';
import { PERIOD_LABELS, type PeriodKey } from '@/core/profit/periods';
import type { Period, RealProfit } from '@/core/profit/real';

const fig = (v: string) => formatDecimalString(v, 3).replace(/(\.\d*?)0+$/, '$1').replace(/\.$/, '');
const ltr = (s: string) => <bdi dir="ltr" className="nw">{s}</bdi>;
const neg = (v: string) => v.startsWith('-');

const KEYS: PeriodKey[] = ['month', 'last', 'year', 'all'];
const href = (q: Record<string, string>) => `/money/profit?${new URLSearchParams(q).toString()}`;

/** الأرباح: the real profit of a period with the three terms it is made of, then the profit of each store, product or country. Only reads. */
export function ProfitScreen(p: {
  periodKey: PeriodKey;
  period: Period;
  real: RealProfit;
  steps: string[];
  by: NodeKind;
  nodes: ByNode;
  nodeSteps: Record<string, string[]>;
  today: string;
}) {
  const q = (over: Record<string, string>): Record<string, string> => ({ p: p.periodKey, ...(p.periodKey === 'custom' ? { from: p.period.from, to: p.period.to } : {}), by: p.by, ...over });
  return (
    <div className="page">
      <div className="page-head">
        <h1>الأرباح</h1>
        <p>الربح الحقيقي = ربح الكاش + فرق المخزون + فرق المستحقات. البضاعة اللي اشتريتها وما انباعت مش خسارة، بتضل مخزون.</p>
      </div>
      <div className="chips" role="group" aria-label="المدة">
        {KEYS.map((k) => <Link key={k} className="chipbtn" aria-pressed={p.periodKey === k} href={href(q({ p: k, from: '', to: '' }))}>{PERIOD_LABELS[k]}</Link>)}
      </div>
      <details className="note" open={p.periodKey === 'custom'}>
        <summary style={{ minHeight: 44, display: 'flex', alignItems: 'center' }}>{PERIOD_LABELS.custom}</summary>
        <form method="get" action="/money/profit" style={{ display: 'grid', gap: 12 }}>
          <input type="hidden" name="p" value="custom" />
          <input type="hidden" name="by" value={p.by} />
          <div className="field"><label htmlFor="pf-from">من</label><input id="pf-from" className="input" type="date" name="from" defaultValue={p.period.from === '1970-01-01' ? '' : p.period.from} required /></div>
          <div className="field"><label htmlFor="pf-to">لحد</label><input id="pf-to" className="input" type="date" name="to" defaultValue={p.period.to} required /></div>
          <div className="btn-row"><button type="submit" className="btn">اعرض</button></div>
        </form>
      </details>

      <section className="card hero" aria-label="الربح الحقيقي">
        <span className="note">الربح الحقيقي · {ltr(p.period.from === '1970-01-01' ? 'من البداية' : p.period.from)} {p.period.from === '1970-01-01' ? null : <>← {ltr(p.period.to)}</>}</span>
        <b className="hero-fig" style={neg(p.real.real) ? { color: 'var(--sys-danger, #b3261e)' } : undefined}>{ltr(fig(p.real.real))}</b>
        <span className="hero-sub"><Explain steps={p.steps} /></span>
      </section>
      <NeedsRate note={mergeNotes(p.real.needsRate, p.nodes.needsRate)} />

      <section className="card" aria-label="من شو انحسب">
        <dl className="kv">
          <div><dt>ربح الكاش</dt><dd>{ltr(fig(p.real.cash))}</dd></div>
          <div><dt>فرق المخزون</dt><dd>{ltr(fig(p.real.stockDelta))}</dd></div>
          <div><dt>فرق المستحقات</dt><dd>{ltr(fig(p.real.receivablesDelta))}</dd></div>
          <div><dt><b>الربح الحقيقي</b></dt><dd><b>{ltr(fig(p.real.real))}</b></dd></div>
        </dl>
        {!p.real.check.agrees && <p className="err" role="alert">الدفاتر ما بتسكّر: لما انقرى من جهة الإيراد والمصاريف طلع {ltr(fig(p.real.check.fromLines))}.</p>}
        {fig(p.real.fx) !== '0' && <p className="note">فرق الصرف بالمدة {ltr(fig(p.real.fx))} — لحاله، ما دخل بالربح.</p>}
      </section>

      <div className="chips" role="group" aria-label="حسب">
        {(['STORE', 'ITEM', 'COUNTRY'] as NodeKind[]).map((k) => <Link key={k} className="chipbtn" aria-pressed={p.by === k} href={href(q({ by: k }))}>حسب {NODE_LABELS[k]}</Link>)}
      </div>
      {p.nodes.rows.length === 0 && !p.nodes.rest ? (
        <div className="empty"><h2>ما في ربح بهالمدة</h2><p>أول ما ينقبض كشف أو ينباع إشي بيظهر ربحه هون.</p></div>
      ) : (
        <div className="order-list" role="list" aria-label={`الربح حسب ${NODE_LABELS[p.by]}`}>
          {p.nodes.rows.map((r) => (
            <div key={r.nodeId} role="listitem" className="order-row">
              <span className="grow"><b>{r.name}</b><small className="note">إيراد {ltr(fig(r.income))} · كلفة {ltr(fig(r.cost))} · مصاريف {ltr(fig(r.expenses))}</small></span>
              <span className="side-fig"><b style={neg(r.profit) ? { color: 'var(--sys-danger, #b3261e)' } : undefined}>{ltr(fig(r.profit))}</b><Explain steps={p.nodeSteps[r.nodeId] ?? []} /></span>
            </div>
          ))}
          {p.nodes.rest && (
            <div role="listitem" className="order-row">
              <span className="grow"><b>غير موزّع</b><small className="note">مصاريف أو أرقام ما إلها {NODE_LABELS[p.by]} محدد</small></span>
              <span className="side-fig"><b>{ltr(fig(p.nodes.rest.profit))}</b></span>
            </div>
          )}
        </div>
      )}
      <p className="note">ربح المتجر والمنتج والبلد حسب اليومي: الإيراد لما ينعمل كشف، وكلفة البضاعة لما تتسلم. هاد بيختلف عن الربح الحقيقي فوق بالبضاعة المشحونة اللي لسا ما رجعت مصاريها.</p>
    </div>
  );
}
