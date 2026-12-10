/**
 * STOCK AND STORAGE TIME (S17):  عمر التخزين = اليوم − تاريخ الدفعة، وقيمة كل شريحة.
 * The age of a batch counts from `fifoAt` (a transfer or a return keeps the original, so moving goods never makes them new). The buckets are the owner's
 * (`analytics.agingBuckets`, default 30 / 60 / 90 days). Also the valuation of the stock per product (value ÷ pieces, each batch at its own price) and the
 * materials the assembly orders consumed in the period — ported from the Workspace's reports with their words (تقييم المخزون · الاستهلاك · كلفة الأوامر).
 */
import type { Prisma, PrismaClient } from '@prisma/client';
import { type Dec, D, ZERO, fixed } from '../money/decimal';
import type { Period } from '../profit/real';
import { dateToDay, dayToDate } from '../rates/rates';
import { getSetting } from '../settings/settings';
import { instantRange } from './common';
import type { Scope } from './scope';

type Client = PrismaClient | Prisma.TransactionClient;
const DAY = 86_400_000;

export interface Bucket {
  key: string;
  label: string;
  value: string;
  qty: string;
  batches: number;
}
export interface Stale {
  batchId: string;
  number: string;
  item: string;
  warehouse: string;
  ageDays: number;
  value: string;
  qty: string;
}
export interface ValuationRow {
  itemId: string;
  name: string;
  qty: string;
  value: string;
  unitCost: string | null;
}
export interface CostOrderRow {
  id: string;
  number: string;
  product: string;
  status: string;
  produced: string | null;
  cost: string;
  unitCost: string | null;
  incomplete: boolean;
}

/** «30,60,90» → [30, 60, 90], sorted, each a whole number of days above zero; a bad list falls back to the default. */
export function bucketEdges(text: string): number[] {
  const nums = text.split(',').map((x) => x.trim()).filter((x) => /^\d+$/.test(x)).map((x) => Number.parseInt(x, 10)).filter((n) => n > 0);
  const uniq = [...new Set(nums)].sort((a, b) => a - b);
  return uniq.length > 0 ? uniq : [30, 60, 90];
}

export function bucketLabels(edges: number[]): { key: string; label: string; from: number; to: number | null }[] {
  const out: { key: string; label: string; from: number; to: number | null }[] = [];
  let from = 0;
  for (const e of edges) {
    out.push({ key: `${from}-${e}`, label: from === 0 ? `لحد ${e} يوم` : `${from + 1} – ${e} يوم`, from, to: e });
    from = e;
  }
  out.push({ key: `${from}+`, label: `أكتر من ${from} يوم`, from, to: null });
  return out;
}

export async function stockAging(client: Client, today: string, scope: Scope): Promise<{ buckets: Bucket[]; stale: Stale[]; total: string; valuation: ValuationRow[]; oldestShare: string | null }> {
  const edges = bucketEdges(await getSetting(client, 'analytics.agingBuckets'));
  const defs = bucketLabels(edges);
  const batches = await client.batch.findMany({
    where: { qtyOnHand: { gt: 0 }, ...(scope.warehouses ? { warehouseId: { in: scope.warehouses } } : {}) },
    select: { id: true, number: true, itemId: true, warehouseId: true, fifoAt: true, qtyOnHand: true, valueBase: true },
  });
  const now = dayToDate(today).getTime();
  const acc = defs.map(() => ({ value: ZERO as Dec, qty: ZERO as Dec, batches: 0 }));
  const aged: { b: (typeof batches)[number]; age: number }[] = [];
  for (const b of batches) {
    const age = Math.max(0, Math.round((now - dayToDate(dateToDay(b.fifoAt)).getTime()) / DAY)); // whole days, by the date of the batch
    const i = defs.findIndex((d) => (d.to === null ? age >= d.from : age <= d.to && age >= (d.from === 0 ? 0 : d.from + 1)));
    const slot = acc[i === -1 ? defs.length - 1 : i]!;
    slot.value = slot.value.plus(D(b.valueBase));
    slot.qty = slot.qty.plus(D(b.qtyOnHand));
    slot.batches++;
    aged.push({ b, age });
  }
  const total = acc.reduce((a, s) => a.plus(s.value), ZERO);
  const buckets: Bucket[] = defs.map((d, i) => ({ key: d.key, label: d.label, value: fixed(acc[i]!.value, 3), qty: fixed(acc[i]!.qty, 3), batches: acc[i]!.batches }));

  const top = await getSetting(client, 'analytics.topRows');
  const oldest = aged.sort((a, b) => b.age - a.age || D(b.b.valueBase).comparedTo(D(a.b.valueBase))).slice(0, top);
  const [items, whs] = await Promise.all([
    client.item.findMany({ where: { id: { in: batches.map((b) => b.itemId) } }, select: { id: true, name: true } }),
    client.warehouse.findMany({ select: { id: true, name: true } }),
  ]);
  const iName = new Map(items.map((i) => [i.id, i.name]));
  const wName = new Map(whs.map((w) => [w.id, w.name]));
  const stale: Stale[] = oldest.map(({ b, age }) => ({ batchId: b.id, number: b.number, item: iName.get(b.itemId) ?? '—', warehouse: wName.get(b.warehouseId) ?? '—', ageDays: age, value: fixed(D(b.valueBase), 3), qty: fixed(D(b.qtyOnHand), 3) }));

  const per = new Map<string, { qty: Dec; value: Dec }>();
  for (const b of batches) {
    const cur = per.get(b.itemId) ?? { qty: ZERO, value: ZERO };
    cur.qty = cur.qty.plus(D(b.qtyOnHand));
    cur.value = cur.value.plus(D(b.valueBase));
    per.set(b.itemId, cur);
  }
  const valuation: ValuationRow[] = [...per.entries()]
    .map(([itemId, v]) => ({ itemId, name: iName.get(itemId) ?? '—', qty: fixed(v.qty, 3), value: fixed(v.value, 3), unitCost: v.qty.isZero() ? null : fixed(v.value.dividedBy(v.qty), 3) }))
    .sort((a, b) => D(b.value).comparedTo(D(a.value)))
    .slice(0, top);
  const last = acc[acc.length - 1]!;
  return { buckets, stale, total: fixed(total, 3), valuation, oldestShare: total.isZero() ? null : fixed(last.value.dividedBy(total).times(100), 1) };
}

/** The materials taken by assembly orders in the period (net of what was put back) and what each assembly order cost. */
export async function assemblyUse(client: Client, p: Period, scope: Scope): Promise<{ consumption: { itemId: string; name: string; qty: string; value: string }[]; orders: CostOrderRow[] }> {
  const orderWhere = { openedAt: instantRange(p), ...(scope.warehouses ? { warehouseId: { in: scope.warehouses } } : {}) };
  const orders = await client.assemblyOrder.findMany({
    where: orderWhere,
    include: { pulls: { select: { qty: true, valueBase: true, unpriced: true, materialItemId: true } }, costs: { select: { amountBase: true } } },
    orderBy: { openedAt: 'desc' },
    take: await getSetting(client, 'analytics.topRows'),
  });
  const all = await client.assemblyPull.findMany({ where: { order: orderWhere }, select: { materialItemId: true, qty: true, valueBase: true } });
  const use = new Map<string, { qty: Dec; value: Dec }>();
  for (const r of all) {
    const cur = use.get(r.materialItemId) ?? { qty: ZERO, value: ZERO };
    cur.qty = cur.qty.plus(D(r.qty));
    cur.value = cur.value.plus(D(r.valueBase));
    use.set(r.materialItemId, cur);
  }
  const ids = [...use.keys(), ...orders.map((o) => o.productItemId)];
  const names = new Map((await client.item.findMany({ where: { id: { in: ids } }, select: { id: true, name: true } })).map((i) => [i.id, i.name]));
  const consumption = [...use.entries()]
    .filter(([, v]) => v.qty.greaterThan(ZERO))
    .map(([itemId, v]) => ({ itemId, name: names.get(itemId) ?? '—', qty: fixed(v.qty, 3), value: fixed(v.value, 3) }))
    .sort((a, b) => D(b.value).comparedTo(D(a.value)));
  const rows: CostOrderRow[] = orders.map((o) => {
    const cost = o.pulls.reduce((a, x) => a.plus(D(x.valueBase)), ZERO).plus(o.costs.reduce((a, x) => a.plus(D(x.amountBase)), ZERO));
    const made = o.producedQty ? D(o.producedQty) : null;
    return {
      id: o.id,
      number: o.number,
      product: names.get(o.productItemId) ?? '—',
      status: o.status,
      produced: made ? fixed(made, 3) : null,
      cost: fixed(cost, 3),
      unitCost: made && made.greaterThan(ZERO) ? fixed(cost.dividedBy(made), 3) : null,
      incomplete: o.pulls.some((x) => x.unpriced),
    };
  });
  return { consumption, orders: rows };
}

export const STOCK_FORMULA = [
  'عمر التخزين = اليوم − تاريخ الدفعة. الدفعة اللي انتقلت لمخزن ثاني بتحافظ على عمرها الأصلي.',
  'قيمة الشريحة = مجموع (كمية كل دفعة فيها × سعر قطعتها هي).',
  'تقييم المخزون: قيمة كل منتج = مجموع قيم دفعاته؛ وسعر القطعة = القيمة ÷ الكمية، للمعلومة بس — كل دفعة بتنباع بسعرها.',
  'الاستهلاك: المواد اللي سحبتها أوامر التجميع بالمدة، بعد ما ينقص اللي انرجع. كلفة الأمر: مواده + تكاليفه، ÷ القطع اللي طلعت.',
];
