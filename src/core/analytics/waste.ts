/**
 * WASTE (S17):  الهدر = Σ الإتلاف «خسارة» حسب السبب؛ المعوَّض يظهر لحاله.
 * Only approved damage counts, on the day it was decided, at the value frozen then (the units at their own batch prices). What a courier or a supplier
 * pays back is shown on its own line — it is waste that was recovered, never netted out of the loss. Other outcomes (an expense, sold outside, a partner's
 * draw) are shown as «غير الخسارة» so nothing is hidden.
 */
import type { Prisma, PrismaClient } from '@prisma/client';
import { type Dec, D, ZERO, fixed } from '../money/decimal';
import type { Period } from '../profit/real';
import { instantRange } from './common';
import type { Scope } from './scope';

type Client = PrismaClient | Prisma.TransactionClient;

export interface WasteRow {
  key: string;
  name: string;
  loss: string;
  compensated: string;
  other: string;
  count: number;
}
export interface Waste {
  total: { loss: string; compensated: string; other: string; count: number };
  byReason: WasteRow[];
  byWarehouse: WasteRow[];
}

export async function wasteAnalysis(client: Client, p: Period, scope: Scope): Promise<Waste> {
  const orders = await client.damageOrder.findMany({
    where: { status: 'APPROVED', decidedAt: instantRange(p), ...(scope.warehouses ? { warehouseId: { in: scope.warehouses } } : {}) },
    select: { reasonId: true, warehouseId: true, outcome: true, valueBase: true },
  });
  const [reasons, whs] = await Promise.all([client.damageReason.findMany({ select: { id: true, name: true } }), client.warehouse.findMany({ select: { id: true, name: true } })]);
  const rName = new Map(reasons.map((r) => [r.id, r.name]));
  const wName = new Map(whs.map((w) => [w.id, w.name]));
  type Acc = { loss: Dec; compensated: Dec; other: Dec; count: number };
  const blank = (): Acc => ({ loss: ZERO, compensated: ZERO, other: ZERO, count: 0 });
  const total = blank();
  const reason = new Map<string, Acc>();
  const house = new Map<string, Acc>();
  const add = (a: Acc, outcome: string | null, v: Dec) => {
    if (outcome === 'LOSS' || outcome === 'EXPENSE') a.loss = a.loss.plus(v);
    else if (outcome === 'COMPENSATED') a.compensated = a.compensated.plus(v);
    else a.other = a.other.plus(v);
    a.count++;
  };
  for (const o of orders) {
    const v = o.valueBase ? D(o.valueBase) : ZERO;
    add(total, o.outcome, v);
    add(reason.get(o.reasonId) ?? reason.set(o.reasonId, blank()).get(o.reasonId)!, o.outcome, v);
    add(house.get(o.warehouseId) ?? house.set(o.warehouseId, blank()).get(o.warehouseId)!, o.outcome, v);
  }
  const rows = (m: Map<string, Acc>, names: Map<string, string>): WasteRow[] =>
    [...m.entries()]
      .map(([key, a]) => ({ key, name: names.get(key) ?? '—', loss: fixed(a.loss, 3), compensated: fixed(a.compensated, 3), other: fixed(a.other, 3), count: a.count }))
      .sort((x, y) => D(y.loss).comparedTo(D(x.loss)));
  return {
    total: { loss: fixed(total.loss, 3), compensated: fixed(total.compensated, 3), other: fixed(total.other, 3), count: total.count },
    byReason: rows(reason, rName),
    byWarehouse: rows(house, wName),
  };
}

export const WASTE_FORMULA = [
  'الهدر = مجموع قيمة الإتلاف اللي اتعتمد «خسارة»، حسب السبب وحسب المخزن.',
  'القيمة هي قيمة القطع بسعر دفعاتها وقت الاعتماد.',
  'المعوَّض (اللي دفعته شركة شحن أو مورّد) بيظهر لحاله وما بينقص من الخسارة.',
];
