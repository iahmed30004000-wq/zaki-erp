/**
 * The alert of the nightly «مطابقة المخزون»: when the owner turned it on (`reconcile.alertOn`, off by default) and the LAST run left open differences at or over
 * `reconcile.alertMinQty` units, the home screen says what differs, where, and what to do. Reading only: nothing is written, nothing is corrected, no customer is
 * involved (item, warehouse, two quantities). A failed or clean last run says nothing here (the link has its own state).
 */
import type { Prisma, PrismaClient } from '@prisma/client';
import { D, fixed } from '../money/decimal';
import { getSetting } from '../settings/settings';
import { FIELD_LABEL } from './reconcile';

type Client = PrismaClient | Prisma.TransactionClient;

export const RECON_ALERT_LINES = 5;
export const RECON_ALERT_STEP = 'افتح «مطابقة المخزون»، راجع الحركات اللي حوالين الصنف، وسكّر الفرق بورقة جرد أو بجملة تشرح ليش هو مقبول.';

export interface ReconAlert {
  at: string;
  minQty: number;
  count: number;
  lines: string[];
  more: number;
  step: string;
}

const trim = (v: string) => v.replace(/(\.\d*?)0+$/, '$1').replace(/\.$/, '');

export async function reconcileAlert(client: Client): Promise<ReconAlert | null> {
  if (!(await getSetting(client, 'reconcile.alertOn'))) return null;
  const minQty = await getSetting(client, 'reconcile.alertMinQty');
  const run = await client.reconRun.findFirst({ orderBy: { at: 'desc' }, include: { rows: { where: { closedAt: null } } } });
  if (!run || run.status !== 'DIFFS') return null;
  const min = D(String(minQty));
  const big = run.rows
    .map((r) => ({ r, diff: D(r.erpValue).minus(D(r.omsValue)) }))
    .filter((x) => x.diff.abs().greaterThanOrEqualTo(min) && !x.diff.isZero())
    .sort((a, b) => b.diff.abs().comparedTo(a.diff.abs()) || (a.r.id < b.r.id ? -1 : 1));
  if (big.length === 0) return null;
  const shown = big.slice(0, RECON_ALERT_LINES);
  const [items, whs] = await Promise.all([
    client.item.findMany({ where: { id: { in: [...new Set(shown.map((x) => x.r.itemId))] } }, select: { id: true, name: true } }),
    client.warehouse.findMany({ where: { id: { in: [...new Set(shown.map((x) => x.r.warehouseId))] } }, select: { id: true, name: true } }),
  ]);
  const im = new Map(items.map((i) => [i.id, i.name])), wm = new Map(whs.map((w) => [w.id, w.name]));
  return {
    at: run.at.toISOString(),
    minQty,
    count: big.length,
    lines: shown.map(({ r, diff }) => `${im.get(r.itemId) ?? 'صنف'} · ${wm.get(r.warehouseId) ?? 'مخزن'} — ${FIELD_LABEL[r.field] ?? r.field}: عندنا ${trim(fixed(D(r.erpValue), 3))} وعند عدّاد المتجر ${trim(fixed(D(r.omsValue), 3))} (الفرق ${trim(fixed(diff, 3))})`),
    more: big.length - shown.length,
    step: RECON_ALERT_STEP,
  };
}
