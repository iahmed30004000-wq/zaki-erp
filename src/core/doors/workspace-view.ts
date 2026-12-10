/**
 * `erp-workspace.v1` (02 §10.5): what the task system may read to put the stock and the assembly orders next to its boards. Without the cost mark on the key there is no price,
 * no cost, no value anywhere in the answer — the fields are not hidden, they are not there. Aggregates and documents only; no customer.
 */
import type { PrismaClient } from '@prisma/client';
import { type Dec, D, ZERO, fixed } from '../money/decimal';
import { stockFigures, batchesOfItem } from '../stock/figures';
import { getSetting } from '../settings/settings';

export interface StockItem {
  code: string; name: string; kind: string; unit: string; on_hand: string; value_base?: string | null;
  batches: { number: string; warehouse: string; received_at: string; qty_on_hand: string; unit_cost_base?: string | null }[];
}

export async function workspaceStock(client: PrismaClient, o: { costs: boolean; cursor?: string; limit: number; now?: Date }): Promise<{ items: StockItem[]; next: string | null }> {
  const items = await client.item.findMany({ where: { isActive: true, isTest: false, ...(o.cursor ? { sku: { gt: o.cursor } } : {}) }, orderBy: { sku: 'asc' }, take: o.limit + 1, include: { unit: { select: { name: true } } } });
  const page = items.slice(0, o.limit);
  const figs = await stockFigures(client, { withCost: o.costs, now: o.now });
  const out: StockItem[] = [];
  for (const i of page) {
    let qty: Dec = ZERO, value: Dec = ZERO;
    for (const f of figs) if (f.itemId === i.id) { qty = qty.plus(D(f.onHand)); if (f.valueBase) value = value.plus(D(f.valueBase)); }
    const batches = await batchesOfItem(client, i.id, { withCost: o.costs, now: o.now });
    out.push({
      code: i.sku, name: i.name, kind: i.kind, unit: i.unit.name, on_hand: fixed(qty, 3), ...(o.costs ? { value_base: fixed(value, 3) } : {}),
      batches: batches.filter((b) => D(b.qtyOnHand).gt(0)).map((b) => ({ number: b.number, warehouse: b.warehouseName, received_at: b.receivedAt, qty_on_hand: b.qtyOnHand, ...(o.costs ? { unit_cost_base: b.unitCost } : {}) })),
    });
  }
  return { items: out, next: items.length > o.limit ? page[page.length - 1]!.sku : null };
}

export interface AssemblyRow {
  number: string; state: 'OPEN' | 'DONE' | 'CANCELLED'; kind: string; product_code: string; product_name: string; warehouse: string;
  planned_qty: string | null; produced_qty: string | null; opened_at: string; finished_at: string | null; url: string; total_cost_base?: string | null;
}

export async function workspaceAssemblyOrders(client: PrismaClient, o: { costs: boolean; state?: string; cursor?: string; limit: number }): Promise<{ items: AssemblyRow[]; next: string | null }> {
  const base = (await getSetting(client, 'app.publicUrl')).replace(/\/+$/, '');
  const rows = await client.assemblyOrder.findMany({
    where: { ...(o.state ? { status: o.state } : {}), ...(o.cursor ? { number: { gt: o.cursor } } : {}) },
    orderBy: { number: 'asc' }, take: o.limit + 1,
    include: { costs: o.costs ? { select: { amountBase: true } } : false, pulls: o.costs ? { select: { valueBase: true } } : false },
  });
  const page = rows.slice(0, o.limit);
  const items = await client.item.findMany({ where: { id: { in: page.map((r) => r.productItemId) } }, select: { id: true, sku: true, name: true } });
  const itemOf = new Map(items.map((i) => [i.id, i]));
  const whs = new Map((await client.warehouse.findMany({ select: { id: true, name: true } })).map((w) => [w.id, w.name]));
  const out = page.map((r): AssemblyRow => {
    const total = o.costs
      ? fixed([...(r.pulls ?? []).map((p) => D(p.valueBase)), ...(r.costs ?? []).map((c) => D(c.amountBase))].reduce((a, b) => a.plus(b), ZERO), 3)
      : undefined;
    return {
      number: r.number, state: r.status as AssemblyRow['state'], kind: r.kind, product_code: itemOf.get(r.productItemId)?.sku ?? '', product_name: itemOf.get(r.productItemId)?.name ?? '',
      warehouse: whs.get(r.warehouseId) ?? '', planned_qty: r.plannedQty ? fixed(D(r.plannedQty), 3) : null, produced_qty: r.producedQty ? fixed(D(r.producedQty), 3) : null,
      opened_at: r.openedAt.toISOString(), finished_at: r.finishedAt ? r.finishedAt.toISOString() : null, url: `${base}/stock/assembly/${r.id}`,
      ...(total !== undefined ? { total_cost_base: total } : {}),
    };
  });
  return { items: out, next: rows.length > o.limit ? page[page.length - 1]!.number : null };
}
