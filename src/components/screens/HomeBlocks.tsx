import Link from 'next/link';
import { curve } from '@/components/ui/curve';
import { Icon } from '@/components/ui/Icon';
import { barWidths } from '@/core/analytics/bars';
import { type Change, type RangeKey, RANGES } from '@/core/home/dashboard';
import { D, fixed } from '@/core/money/decimal';
import { formatDecimalString } from '@/core/money/format';

const fig = (v: string) => formatDecimalString(v, 2).replace(/(\.\d*?)0+$/, '$1').replace(/\.$/, '');
/** A big figure is read without its pennies: from 10,000 up it is rounded to whole units, so it is never cut on a phone. */
const whole = (v: string) => (/^-?\d{5,}/.test(v) ? formatDecimalString(fixed(D(v), 0), 0) : fig(v));
const ltr = (s: string) => <bdi dir="ltr" className="nw">{s}</bdi>;

/** The range of the whole home: four links, so the address keeps it and «رجوع» works. */
export function RangePicker({ value }: { value: RangeKey }) {
  return (
    <nav className="range" aria-label="المدة">
      {RANGES.map((r) => (
        <Link key={r.key} href={r.key === '30d' ? '/' : `/?r=${r.key}`} aria-current={r.key === value ? 'true' : undefined} aria-label={r.long} scroll={false}>
          {r.label}
        </Link>
      ))}
    </nav>
  );
}

const W = 76, H = 30;

/** One figure: its name, the figure, how much it moved against the time before, and a little line of its days. Opens its screen. */
export function KpiCard({ label, value, unit, href, change, note, spark }: {
  label: string;
  value: string;
  unit?: string;
  href: string;
  change: Change | null;
  /** What the change is against — or why there is none. */
  note: string;
  spark: number[];
}) {
  const pts = spark.map((v, i): [number, number] => [2 + (i / Math.max(1, spark.length - 1)) * (W - 4), H - 3 - (v / 1000) * (H - 6)]);
  const line = curve(pts);
  const last = pts[pts.length - 1];
  return (
    <Link href={href} className="card kpi" aria-label={`${label}: ${whole(value)}${unit ? ` ${unit}` : ''}${change ? `، ${change.text} ${note}` : ''}`}>
      <span className="kpi-name">{label}</span>
      <span className="kpi-main">
        <b className={value.startsWith('-') ? 'kpi-fig neg' : 'kpi-fig'}>{ltr(whole(value))}{unit && <small>{ltr(unit)}</small>}</b>
        {last && (
          <svg className="spark" width={W} height={H} viewBox={`0 0 ${W} ${H}`} aria-hidden="true">
            <path className="spark-area" d={`${line} L ${last[0]} ${H} L ${pts[0][0]} ${H} Z`} />
            <path className="spark-line" d={line} />
            <circle className={change ? (change.good ? 'spark-end good' : 'spark-end bad') : 'spark-end'} cx={last[0]} cy={last[1]} r="2.75" />
          </svg>
        )}
      </span>
      <span className="kpi-foot">
        {change && (
          <span className={change.good ? 'delta delta-good' : 'delta delta-bad'}>
            <Icon name={change.up ? 'arrow-up' : 'arrow-down'} />{ltr(change.text)}
          </span>
        )}
        <small>{note}</small>
      </span>
    </Link>
  );
}

/** «المصاريف حسب النوع»: a bar per type, each against the biggest. */
export function TypeBars({ title, total, rows }: { title: string; total: string; rows: { key: string; label: string; amount: string; share: string | null }[] }) {
  const widths = barWidths(rows.map((r) => r.amount));
  return (
    <section className="card block-card" aria-label={title}>
      <div className="block-head"><h2>{title}</h2><span className="note">{ltr(fig(total))}</span></div>
      {rows.length === 0 ? (
        <p className="block-empty">ما في مصاريف بهالمدة.</p>
      ) : (
        <ul className="typebars">
          {rows.map((r, i) => (
            <li key={r.key}>
              <span className="spread"><span className="ellipsis">{r.label}</span><span className="nw">{ltr(fig(r.amount))}{r.share !== null && <small>{ltr(`${r.share}%`)}</small>}</span></span>
              {/* a drawing attribute, not a style: the bar starts at the right edge like the text */}
              <svg className="typebar" width="100%" height="6" aria-hidden="true"><rect x={`${100 - widths[i]}%`} width={`${widths[i]}%`} height="6" rx="3" /></svg>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
