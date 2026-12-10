/** The period picker of the profit screen — pure, no clock: the caller passes today (the owner's zone). All days are «YYYY-MM-DD». */
import { isDay } from '../rates/rates';
import type { Period } from './real';

export type PeriodKey = 'month' | 'last' | 'year' | 'all' | 'custom';
export const PERIOD_LABELS: Record<PeriodKey, string> = { month: 'هالشهر', last: 'الشهر الماضي', year: 'هالسنة', all: 'من البداية', custom: 'بين تاريخين' };

const pad = (n: number) => String(n).padStart(2, '0');
const lastDayOf = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).getUTCDate();

export function periodOf(key: string | undefined, today: string, from?: string, to?: string): { key: PeriodKey; period: Period } {
  const y = Number.parseInt(today.slice(0, 4), 10);
  const m = Number.parseInt(today.slice(5, 7), 10);
  if (key === 'custom' && from && to && isDay(from) && isDay(to) && from <= to) return { key: 'custom', period: { from, to } };
  if (key === 'last') {
    const py = m === 1 ? y - 1 : y;
    const pm = m === 1 ? 12 : m - 1;
    return { key: 'last', period: { from: `${py}-${pad(pm)}-01`, to: `${py}-${pad(pm)}-${pad(lastDayOf(py, pm))}` } };
  }
  if (key === 'year') return { key: 'year', period: { from: `${y}-01-01`, to: today } };
  if (key === 'all') return { key: 'all', period: { from: '1970-01-01', to: today } };
  return { key: 'month', period: { from: `${y}-${pad(m)}-01`, to: today } };
}
