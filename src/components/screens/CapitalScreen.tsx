import Link from 'next/link';
import { Explain } from '@/components/ui/Explain';
import { NeedsRate } from '@/components/ui/NeedsRate';
import type { UnratedNote } from '@/core/ledger/unrated';
import type { CapitalResult, RowKey } from '@/core/capital/capital';
import type { DrillRow } from '@/core/capital/drill';
import { formatDecimalString } from '@/core/money/format';

const fig = (v: string) => formatDecimalString(v, 3).replace(/(\.\d*?)0+$/, '$1').replace(/\.$/, '');
const ltr = (s: string) => <bdi dir="ltr" className="nw">{s}</bdi>;
/** A note that may carry a currency code or a number: every Latin run goes in its own left-to-right box. */
const plain = (text: string) => text.split(/([A-Za-z0-9.,:-]*[A-Za-z0-9][A-Za-z0-9.,:-]*)/).map((part, i) => (i % 2 === 1 ? <bdi key={i} dir="ltr" className="nw">{part}</bdi> : part));
const href = (q: Record<string, string>) => `/money/capital${Object.keys(q).length ? `?${new URLSearchParams(q).toString()}` : ''}`;

/** رأس المال: the one figure, its six rows (each opens its own rows), and two grey lines that are not added. Only reads. */
export function CapitalScreen(p: {
  cap: CapitalResult;
  steps: string[];
  change: { since: string; change: string } | null;
  countries: { id: string; name: string }[];
  warehouses: { id: string; name: string }[];
  countryId: string;
  warehouseId: string;
  open: RowKey | null;
  drill: { rows: DrillRow[]; more: boolean; needsRate: UnratedNote | null } | null;
  more: number;
  take: number;
}) {
  const filterQ: Record<string, string> = p.warehouseId ? { warehouse: p.warehouseId } : p.countryId ? { country: p.countryId } : {};
  const chip = (label: string, q: Record<string, string>, pressed: boolean) => <Link className="chipbtn" aria-pressed={pressed} href={href(q)}>{label}</Link>;
  const { cap } = p;
  const up = p.change && !p.change.change.startsWith('-') && p.change.change !== '0.000';
  return (
    <div className="page">
      <div className="page-head">
        <h1>رأس المال</h1>
        <p>كل اللي عندك بسعر تكلفته: فلوس بالمحافظ، بضاعة ومواد، وما لك عند شركات الشحن. بالتاريخ اللي تحت.</p>
      </div>
      <div className="tools">
        <div className="chips tabs" role="group" aria-label="البلد">
          {chip('الكل', {}, !p.countryId && !p.warehouseId)}
          {p.countries.map((c) => <span key={c.id}>{chip(c.name, { country: c.id }, p.countryId === c.id && !p.warehouseId)}</span>)}
        </div>
        {p.warehouses.length > 0 && (
          <details className="filters">
            <summary>{p.warehouseId ? `مخزن: ${p.warehouses.find((w) => w.id === p.warehouseId)?.name ?? ''}` : 'حسب مخزن (بضاعة بس)'}</summary>
            <div className="chips tabs" role="group" aria-label="المخزن">{p.warehouses.map((w) => <span key={w.id}>{chip(w.name, { warehouse: w.id }, p.warehouseId === w.id)}</span>)}</div>
          </details>
        )}
      </div>

      <section className="card hero" aria-label="رأس المال">
        <span className="note">رأس المال · {ltr(cap.day)}</span>
        <b className="hero-fig">{ltr(fig(cap.total))} <small>{ltr(cap.base)}</small></b>
        <span className="hero-sub">
          <Explain steps={p.steps} />
          {p.change ? <span className={`chip chip-dot ${up ? 'chip-ok' : 'chip-warn'}`}>{up ? 'زاد' : 'نقص'} {ltr(fig(p.change.change.replace('-', '')))} عن {ltr(p.change.since)}</span> : null}
        </span>
      </section>
      <NeedsRate note={cap.needsRate} />

      <div className="order-list" role="list" aria-label="مكوّنات رأس المال">
        {cap.rows.map((r) => {
          const isOpen = p.open === r.key;
          return (
            <Link key={r.key} role="listitem" className="order-row" aria-current={isOpen ? 'true' : undefined} href={href(isOpen ? filterQ : { ...filterQ, open: r.key })}>
              <span className="grow"><b>{r.label}</b><small className="note">{r.key === 'wallets' ? `${r.count} محفظة` : r.key === 'receivables' ? `${r.count} مستحق` : `${r.count} مخزن`}</small></span>
              <span className="side-fig"><b>{ltr(fig(r.amount))}</b></span>
            </Link>
          );
        })}
      </div>

      {p.drill && p.open && (
        <section className="card" aria-label="صفوف البند">
          <h2>{cap.rows.find((r) => r.key === p.open)!.label}</h2>
          <NeedsRate note={p.drill.needsRate} />
          {p.drill.rows.length === 0 ? (
            <p className="note">ما في صفوف هون.</p>
          ) : (
            <div className="order-list" role="list">
              {p.drill.rows.map((r) => {
                const inner = (
                  <>
                    <span className="grow"><b>{r.title}</b>{r.note ? <small className="note">{plain(r.note)}</small> : null}</span>
                    <span className="side-fig"><b>{ltr(fig(r.amount))}</b></span>
                  </>
                );
                return r.href ? <Link key={r.id} role="listitem" className="order-row" href={r.href}>{inner}</Link> : <div key={r.id} role="listitem" className="order-row">{inner}</div>;
              })}
            </div>
          )}
          {p.drill.more && <Link className="btn" href={href({ ...filterQ, open: p.open, more: String(p.more + p.take) })}>أكتر</Link>}
        </section>
      )}

      {(cap.outside.shippedOut !== null || cap.outside.deliveredNoStatement !== null) && (
        <section className="card" aria-label="خارج الرقم">
          <h2>تحت الرقم، ما بينضاف عليه</h2>
          {cap.outside.shippedOut !== null && (
            <div className="rowitem"><span className="grow"><b>بضاعة مشحونة لسا ما رجعت مصاريها</b><small className="note">بسعر تكلفتها</small></span><b>{ltr(fig(cap.outside.shippedOut))}</b></div>
          )}
          {cap.outside.deliveredNoStatement !== null && (
            <div className="rowitem"><span className="grow"><b>مسلَّم ولسا ما إجا كشفه</b><small className="note">{cap.outside.deliveredNoStatement.orders} طلب · المتوقع قبل أجرة الشحن</small></span><b>{ltr(fig(cap.outside.deliveredNoStatement.amount))}</b></div>
          )}
        </section>
      )}
    </div>
  );
}
