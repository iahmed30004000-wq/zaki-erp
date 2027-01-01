'use client';

import { type KeyboardEvent, useEffect, useId, useRef, useState } from 'react';
import { curve } from '@/components/ui/curve';
import { Icon } from '@/components/ui/Icon';

export interface ChartPoint {
  label: string;
  tick: string;
  /** The words of the figures, ready to read. */
  now: string;
  before: string;
  /** Their places on the drawing, 0 (bottom) … 1000 (top). */
  atNow: number;
  atBefore: number;
  change: { text: string; good: boolean } | null;
}

const H = 240;
const PAD = { top: 16, right: 14, bottom: 30, left: 62 };
const TIP = 190;
const ltr = (s: string) => <bdi dir="ltr" className="nw">{s}</bdi>;

/**
 * The sales of the range: this time as a filled line, the time before it dashed. Point at it (or the arrows of the keyboard) to read a
 * day; the second button shows the same figures as a table. It only draws: every figure and place comes ready from the server.
 */
export function SalesChart({ title, total, change, points, ticks, empty }: {
  title: string;
  total: string;
  change: { text: string; good: boolean } | null;
  points: ChartPoint[];
  ticks: { text: string; at: number }[];
  /** Nothing was sold in either time: say so over the empty drawing. */
  empty: boolean;
}) {
  const [view, setView] = useState<'chart' | 'table'>('chart');
  const [at, setAt] = useState<number | null>(null);
  const plot = useRef<HTMLDivElement>(null);
  const [w, setW] = useState(640);
  const id = useId();
  useEffect(() => {
    const el = plot.current;
    if (!el) return;
    const see = new ResizeObserver(([e]) => setW(Math.max(260, Math.round(e.contentRect.width))));
    see.observe(el);
    return () => see.disconnect();
  }, [view]);

  const last = points.length - 1;
  const innerW = w - PAD.left - PAD.right;
  const innerH = H - PAD.top - PAD.bottom;
  const x = (i: number) => PAD.left + (last === 0 ? innerW / 2 : (i / last) * innerW);
  const y = (v: number) => PAD.top + innerH - (v / 1000) * innerH;
  const now = curve(points.map((p, i) => [x(i), y(p.atNow)]));
  const before = curve(points.map((p, i) => [x(i), y(p.atBefore)]));
  const zero = ticks.find((t) => t.text === '0')?.at ?? 0;
  const every = Math.ceil(points.length / Math.max(2, Math.floor(innerW / 64)));
  const p = at === null ? null : points[at];

  const pick = (clientX: number) => {
    const box = plot.current?.getBoundingClientRect();
    if (box) setAt(Math.max(0, Math.min(last, Math.round(((clientX - box.left - PAD.left) / innerW) * last))));
  };
  const onKey = (e: KeyboardEvent) => {
    const next = { ArrowRight: Math.min(last, (at ?? last - 1) + 1), ArrowLeft: Math.max(0, (at ?? last + 1) - 1), Home: 0, End: last }[e.key];
    if (e.key === 'Escape') return setAt(null);
    if (next === undefined) return;
    e.preventDefault();
    setAt(next);
  };

  return (
    <section className="card block-card chart-card" aria-label={title}>
      <div className="block-head">
        <div>
          <h2>{title}</h2>
          <p className="chart-total"><b>{ltr(total)}</b>{change && <span className={change.good ? 'delta delta-good' : 'delta delta-bad'}>{ltr(change.text)}</span>}</p>
        </div>
        <div className="chart-side">
          <ul className="legend" aria-hidden="true"><li className="lg-now">هالمدة</li><li className="lg-before">اللي قبلها</li></ul>
          <div className="seg seg-icons" role="group" aria-label="طريقة العرض">
            <button type="button" aria-label="رسم" aria-pressed={view === 'chart'} onClick={() => setView('chart')}><Icon name="bar-chart" /></button>
            <button type="button" aria-label="جدول" aria-pressed={view === 'table'} onClick={() => setView('table')}><Icon name="menu" /></button>
          </div>
        </div>
      </div>
      {view === 'chart' ? (
        <div
          ref={plot}
          className="plot"
          role="group"
          tabIndex={0}
          aria-label={`${title}: ${total}. استعمل السهمين لتقرا كل نقطة.`}
          onKeyDown={onKey}
          onPointerMove={(e) => pick(e.clientX)}
          onPointerDown={(e) => pick(e.clientX)}
          onPointerLeave={() => setAt(null)}
          onBlur={() => setAt(null)}
        >
          <svg width="100%" height={H} viewBox={`0 0 ${w} ${H}`} aria-hidden="true">
            <defs>
              <linearGradient id={id} x1="0" x2="0" y1="0" y2="1"><stop className="grad-top" offset="0" /><stop className="grad-end" offset="1" /></linearGradient>
            </defs>
            {ticks.map((t) => (
              <g key={t.at}>
                <line className={t.at === zero ? 'rule rule-zero' : 'rule'} x1={PAD.left} x2={w - PAD.right} y1={y(t.at)} y2={y(t.at)} />
                <text x={PAD.left - 10} y={y(t.at)} dy="0.32em" className="side-text">{t.text}</text>
              </g>
            ))}
            {points.map((q, i) =>
              // every nth name and the last one; the one that would crowd the last is dropped
              i === last || (i % every === 0 && last - i >= every * 0.7) ? (
                <text key={i} x={x(i)} y={H - 8} className={i === 0 ? 'foot-text foot-first' : i === last ? 'foot-text foot-last' : 'foot-text'}>{q.tick}</text>
              ) : null,
            )}
            {!empty && (
              <g className="draw">
                <path className="line-before" d={before} />
                <path d={`${now} L ${x(last)} ${y(zero)} L ${x(0)} ${y(zero)} Z`} fill={`url(#${id})`} />
                <path className="line-now" d={now} />
              </g>
            )}
            {p && at !== null && (
              <g>
                <line className="cross" x1={x(at)} x2={x(at)} y1={PAD.top} y2={PAD.top + innerH} />
                <circle className="dot-before" cx={x(at)} cy={y(p.atBefore)} r="3.5" />
                <circle className="dot-now" cx={x(at)} cy={y(p.atNow)} r="4.5" />
              </g>
            )}
          </svg>
          {empty && <p className="plot-empty">ما في مبيعات بهالمدة لسا. المبيعات بتنكتب لما ينعمل كشف الشحن.</p>}
          {p && at !== null && (
            // where the finger is: the one style a class cannot hold
            <div className="tip" aria-hidden="true" style={{ left: x(at) > w - TIP - 20 ? x(at) - TIP - 12 : x(at) + 12 }}>
              <span className="note">{p.label}</span>
              <span className="tip-row"><span className="lg-now">هالمدة</span><b>{ltr(p.now)}</b></span>
              <span className="tip-row"><span className="lg-before">اللي قبلها</span><span>{ltr(p.before)}</span></span>
              {p.change && <span className={p.change.good ? 'tip-change good' : 'tip-change bad'}>{ltr(p.change.text)}</span>}
            </div>
          )}
          <span className="sr-only" aria-live="polite">{p ? `${p.label}: ${p.now}، وقبلها ${p.before}` : ''}</span>
        </div>
      ) : (
        <div className="plot-table" tabIndex={0} role="group" aria-label={`${title} بجدول`}>
          <table className="tbl">
            <thead><tr><th scope="col">اليوم</th><th scope="col" className="ta-end">هالمدة</th><th scope="col" className="ta-end">اللي قبلها</th></tr></thead>
            <tbody>
              {[...points].reverse().map((q) => <tr key={q.label}><th scope="row">{q.label}</th><td className="ta-end">{ltr(q.now)}</td><td className="ta-end note">{ltr(q.before)}</td></tr>)}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
