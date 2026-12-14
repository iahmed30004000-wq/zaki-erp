/**
 * `erp-mediabuyer.v1` (02 §10.4): one row per sold product — what a piece costs, how much is left and for how many days, what the ads took and what a delivered piece earned.
 * The window is thirty days (the field names say so). Aggregates only; money as decimal strings. A key must carry the cost mark to read it (the door checks).
 */
import type { PrismaClient } from '@prisma/client';
import { itemExpenseShares, productProfit } from '../analytics/product-profit';
import { parseLevel, resolveScope } from '../analytics/scope';
import { type Dec, D, ZERO, fixed } from '../money/decimal';
import { dayToDate, todayOf } from '../rates/rates';
import { stockFigures } from '../stock/figures';

export interface EconomicsRow {
  code: string;
  name: string;
  unit_cost_base: string | null;
  stock_units: string;
  stock_days: string | null;
  ad_spend_approved_30d: string;
  delivered_30d: string;
  profit_per_piece_30d: string | null;
}

export const ECONOMICS_DAYS = 30;
const addDays = (day: string, n: number) => new Date(dayToDate(day).getTime() + n * 86_400_000).toISOString().slice(0, 10);

/** One page: rows after `cursor` (a code), at most `limit`. `next` is the cursor of the following page or null. */
export async function itemsEconomics(client: PrismaClient, o: { cursor?: string; limit: number; now?: Date }): Promise<{ items: EconomicsRow[]; next: string | null }> {
  const now = o.now ?? new Date();
  const today = await todayOf(client, now);
  const period = { from: addDays(today, -(ECONOMICS_DAYS - 1)), to: today };
  const scope = await resolveScope(client, parseLevel(undefined, undefined));
  const items = await client.item.findMany({ where: { kind: 'PRODUCT', isActive: true, isTest: false, ...(o.cursor ? { sku: { gt: o.cursor } } : {}) }, orderBy: { sku: 'asc' }, take: o.limit + 1, select: { id: true, sku: true, name: true } });
  const page = items.slice(0, o.limit);
  const ids = page.map((i) => i.id);
  const [figs, shares, profits, lots] = await Promise.all([
    stockFigures(client, { withCost: true, now }),
    itemExpenseShares(client, period, scope),
    productProfit(client, period, scope),
    client.shipLot.groupBy({ by: ['itemId'], where: { itemId: { in: ids }, state: 'DELIVERED', createdAt: { gte: new Date(`${period.from}T00:00:00.000Z`), lte: new Date(`${period.to}T23:59:59.999Z`) } }, _sum: { qty: true } }),
  ]);
  const stock = new Map<string, { qty: Dec; value: Dec }>();
  for (const f of figs) { const c = stock.get(f.itemId) ?? { qty: ZERO, value: ZERO }; stock.set(f.itemId, { qty: c.qty.plus(D(f.onHand)), value: c.value.plus(f.valueBase ? D(f.valueBase) : ZERO) }); }
  const delivered = new Map(lots.map((l) => [l.itemId, l._sum.qty ? D(l._sum.qty) : ZERO]));
  const profit = new Map(profits.rows.map((r) => [r.itemId, D(r.profit)]));
  const rows = page.map((i): EconomicsRow => {
    const s = stock.get(i.id) ?? { qty: ZERO, value: ZERO };
    const d = delivered.get(i.id) ?? ZERO;
    return {
      code: i.sku, name: i.name,
      unit_cost_base: s.qty.gt(0) ? fixed(s.value.div(s.qty), 3) : null,
      stock_units: fixed(s.qty, 3),
      stock_days: d.gt(0) ? fixed(s.qty.div(d.div(ECONOMICS_DAYS)), 1) : null,
      ad_spend_approved_30d: fixed(shares.get(i.id)?.ads ?? ZERO, 3),
      delivered_30d: fixed(d, 3),
      // Fix 1d: with lines still waiting for a rate the profit is not whole — «—» (null), never a number that looks complete.
      profit_per_piece_30d: !profits.needsRate && d.gt(0) && profit.has(i.id) ? fixed(profit.get(i.id)!.div(d), 3) : null,
    };
  });
  return { items: rows, next: items.length > o.limit ? page[page.length - 1]!.sku : null };
}
