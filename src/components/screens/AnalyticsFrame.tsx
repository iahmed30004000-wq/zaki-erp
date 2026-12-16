import Link from 'next/link';
import type { ReactNode } from 'react';
import { barWidths } from '@/core/analytics/bars';
import { type Level, type LevelKind, LEVEL_LABELS } from '@/core/analytics/scope';
import { formatDecimalString } from '@/core/money/format';
import { PERIOD_LABELS, type PeriodKey } from '@/core/profit/periods';

export const fig = (v: string, places = 3) => formatDecimalString(v, places).replace(/(\.\d*?)0+$/, '$1').replace(/\.$/, '');
export const ltr = (s: string) => <bdi dir="ltr" className="nw">{s}</bdi>;

export const TABS = [
  { key: 'products', label: 'المنتجات' },
  { key: 'ads', label: 'الإعلانات' },
  { key: 'stock', label: 'المخزون والعمر' },
  { key: 'waste', label: 'الهدر' },
  { key: 'expenses', label: 'المصاريف' },
] as const;
export type TabKey = (typeof TABS)[number]['key'];

export interface FrameProps {
  tab: TabKey;
  level: Level;
  periodKey: PeriodKey;
  scopeLabel: string;
  choices: Record<Exclude<LevelKind, 'ALL'>, { id: string; name: string }[]>;
}

const url = (tab: string, q: { level?: Level; p?: string }) => {
  const params = new URLSearchParams();
  if (q.level && q.level.kind !== 'ALL' && q.level.id) {
    params.set('level', q.level.kind);
    params.set('id', q.level.id);
  }
  if (q.p && q.p !== 'month') params.set('p', q.p);
  const s = params.toString();
  return `/analytics/${tab}${s ? `?${s}` : ''}`;
};

/** The frame of every analytics tab: the five tabs, the level chip (الكل · بلد · متجر · مخزن) with the nodes of the chosen kind, and the period. */
export function AnalyticsFrame({ tab, level, periodKey, scopeLabel, choices, children }: FrameProps & { children: ReactNode }) {
  const kinds: LevelKind[] = ['ALL', 'COUNTRY', 'STORE', 'WAREHOUSE'];
  return (
    <div className="page">
      <div className="page-head">
        <h1>التحليلات</h1>
        <p>نفس المعادلة بكل مستوى: الفلتر بيغيّر شو بنقرا، مش كيف بنحسب. <b>{scopeLabel}</b></p>
      </div>
      <div className="chips" role="group" aria-label="التبويب">
        {TABS.map((t) => <Link key={t.key} className="chipbtn" aria-pressed={tab === t.key} href={url(t.key, { level, p: periodKey })}>{t.label}</Link>)}
      </div>
      <div className="chips" role="group" aria-label="المستوى">
        {kinds.map((k) => {
          const first = k === 'ALL' ? undefined : choices[k][0];
          const target: Level = k === 'ALL' ? { kind: 'ALL', id: null } : { kind: k, id: level.kind === k ? level.id : first?.id ?? null };
          return <Link key={k} className="chipbtn" aria-pressed={level.kind === k} href={url(tab, { level: target, p: periodKey })}>{LEVEL_LABELS[k]}</Link>;
        })}
      </div>
      {level.kind !== 'ALL' && (
        <div className="chips" role="group" aria-label={LEVEL_LABELS[level.kind]}>
          {choices[level.kind].map((n) => <Link key={n.id} className="chipbtn" aria-pressed={level.id === n.id} href={url(tab, { level: { kind: level.kind, id: n.id }, p: periodKey })}>{n.name}</Link>)}
          {choices[level.kind].length === 0 && <span className="note">ما في {LEVEL_LABELS[level.kind]} لسا.</span>}
        </div>
      )}
      <div className="chips" role="group" aria-label="المدة">
        {(['month', 'last', 'year', 'all'] as PeriodKey[]).map((k) => <Link key={k} className="chipbtn" aria-pressed={periodKey === k} href={url(tab, { level, p: k })}>{PERIOD_LABELS[k]}</Link>)}
      </div>
      <div className="btn-row"><a className="btn btn-ghost" href={`/api/analytics/export?tab=${tab}${level.kind !== 'ALL' && level.id ? `&level=${level.kind}&id=${encodeURIComponent(level.id)}` : ''}&p=${periodKey}`} download>نزّل الجدول (CSV)</a></div>
      {children}
    </div>
  );
}

/** One sentence that says the finding. */
export function Finding({ children }: { children: ReactNode }) {
  return <section className="card" aria-label="الخلاصة"><p style={{ margin: 0, fontSize: 18, lineHeight: 1.6 }}>{children}</p></section>;
}

/** A bar chart drawn from the same rows as the table under it. */
export function Bars({ title, rows }: { title: string; rows: { key: string; label: string; value: string; text?: string }[] }) {
  const widths = barWidths(rows.map((r) => r.value));
  return (
    <section className="card" aria-label={title}>
      <h2>{title}</h2>
      <div role="img" aria-label={`${title}: ${rows.map((r) => `${r.label} ${r.text ?? fig(r.value)}`).join('، ')}`} style={{ display: 'grid', gap: 10 }}>
        {rows.map((r, i) => (
          <div key={r.key} style={{ display: 'grid', gap: 4 }}>
            <span style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}><span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{r.label}</span><b>{ltr(r.text ?? fig(r.value))}</b></span>
            <span aria-hidden="true" style={{ display: 'block', height: 10, borderRadius: 6, background: 'var(--sys-border)' }}>
              <span style={{ display: 'block', height: '100%', width: `${widths[i]}%`, borderRadius: 6, background: r.value.startsWith('-') ? 'var(--sys-danger, #b3261e)' : 'var(--sys-primary)' }} />
            </span>
          </div>
        ))}
      </div>
    </section>
  );
}

/** The table and the formula, one tap away. */
export function Behind({ summary, formula, children }: { summary: string; formula: string[]; children: ReactNode }) {
  return (
    <details className="card">
      <summary style={{ minHeight: 44, display: 'flex', alignItems: 'center' }}>{summary}</summary>
      <div style={{ display: 'grid', gap: 12, paddingTop: 8 }}>
        {children}
        <div aria-label="المعادلة"><b>المعادلة</b><ol>{formula.map((f, i) => <li key={i}>{f}</li>)}</ol></div>
      </div>
    </details>
  );
}

export function Small() {
  return <span className="chip chip-dot chip-warn">عيّنة صغيرة</span>;
}
