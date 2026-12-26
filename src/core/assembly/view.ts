/** Reading orders for the screens: the list, and one order with its pulls (per material, with the lots they came from), its costs and its figures. Cost is a key. */
import type { Prisma, PrismaClient } from '@prisma/client';
import { type Dec, D, ZERO, fixed } from '../money/decimal';
import { round6 } from '../money/round';
import { orderFigures } from './common';
import { recipeOffered } from './save-recipe';
import { suggestPieces } from './suggest';

type Client = PrismaClient | Prisma.TransactionClient;

export interface OrderRow {
  id: string;
  number: string;
  status: string;
  productName: string;
  warehouseName: string;
  producedQty: string | null;
  plannedQty: string | null;
  openedAt: string;
  /** Null without the cost key. */
  wip: string | null;
  incompleteCost: boolean;
  /** What the person wrote about the waste when the order was finished (null = nothing). */
  wasteNote: string | null;
}

export async function listOrders(client: Client, f: { status: 'OPEN' | 'DONE'; productId?: string; warehouseId?: string; withCost: boolean; take?: number }): Promise<OrderRow[]> {
  const rows = await client.assemblyOrder.findMany({
    where: { status: f.status === 'OPEN' ? 'OPEN' : { in: ['DONE', 'CANCELLED'] }, ...(f.productId ? { productItemId: f.productId } : {}), ...(f.warehouseId ? { warehouseId: f.warehouseId } : {}) },
    orderBy: { openedAt: 'desc' },
    take: f.take ?? 100,
  });
  const [items, whs] = await Promise.all([
    client.item.findMany({ where: { id: { in: [...new Set(rows.map((r) => r.productItemId))] } }, select: { id: true, name: true } }),
    client.warehouse.findMany({ where: { id: { in: [...new Set(rows.map((r) => r.warehouseId))] } }, select: { id: true, name: true } }),
  ]);
  const inn = new Map(items.map((x) => [x.id, x.name])), wn = new Map(whs.map((x) => [x.id, x.name]));
  const out: OrderRow[] = [];
  for (const r of rows) {
    const fig = f.withCost || r.status === 'OPEN' ? await orderFigures(client, r.id) : null;
    out.push({
      id: r.id, number: r.number, status: r.status, productName: inn.get(r.productItemId) ?? '—', warehouseName: wn.get(r.warehouseId) ?? '—',
      producedQty: r.producedQty ? fixed(D(r.producedQty), 3) : null, plannedQty: r.plannedQty ? fixed(D(r.plannedQty), 3) : null, openedAt: r.openedAt.toISOString(), wasteNote: r.wasteNote ?? null,
      wip: f.withCost && fig ? fixed(fig.wip, 6) : null, incompleteCost: !!fig && fig.unpricedLots > 0,
    });
  }
  return out;
}

export interface OrderView extends OrderRow {
  productItemId: string;
  warehouseId: string;
  outputBatchId: string | null;
  outputBatchNumber: string | null;
  recipeVersionId: string | null;
  hasVariants: boolean;
  variants: { id: string; label: string }[];
  /** Per material: what is in the order now, and the pulls it came in (a pull is returnable whole or by line). */
  materials: { materialItemId: string; name: string; unitName: string; qty: string; value: string | null; pulls: { pullNo: number; qty: string; lots: { batchNumber: string; qty: string; unpriced: boolean }[]; returned: boolean; /** Nothing of it is left and part of it was written off broken (not only returned). */ gone?: boolean }[] }[];
  costs: { id: string; typeName: string; amountBase: string; commissionBase: string; day: string; /** Still open to «ألغِ»: an original nobody reversed. */ canReverse: boolean; /** A cost taken back, or the mirror row that takes it back. */ reversed: boolean }[] | null;
  /** The live line «لو خلصت هلّق»: needs the pieces typed, so it is `wip` only; the unit cost is computed by the sheet from `wip`. */
  suggestedPieces: string | null;
  recipeOffer: boolean;
  /** Null while the order is open. */
  unitCost: string | null;
}

export async function orderView(client: Client, id: string, withCost: boolean): Promise<OrderView | null> {
  const o = await client.assemblyOrder.findUnique({ where: { id }, include: { pulls: { orderBy: { createdAt: 'asc' } }, costs: { orderBy: { createdAt: 'asc' } } } });
  if (!o) return null;
  const [product, wh, fig, mats, types, batches] = await Promise.all([
    client.item.findUniqueOrThrow({ where: { id: o.productItemId }, include: { variants: { where: { isActive: true } } } }),
    client.warehouse.findUniqueOrThrow({ where: { id: o.warehouseId } }),
    orderFigures(client, o.id),
    client.item.findMany({ where: { id: { in: [...new Set(o.pulls.map((p) => p.materialItemId))] } }, include: { unit: true } }),
    client.costType.findMany({ select: { id: true, name: true } }),
    client.batch.findMany({ where: { id: { in: [...new Set([...o.pulls.map((p) => p.batchId), ...(o.outputBatchId ? [o.outputBatchId] : [])])] } }, select: { id: true, number: true } }),
  ]);
  const mn = new Map(mats.map((m) => [m.id, m])), tn = new Map(types.map((t) => [t.id, t.name])), bn = new Map(batches.map((b) => [b.id, b.number]));
  const reversed = new Set(o.pulls.flatMap((p) => (p.reversalOfId ? [p.reversalOfId] : [])));
  const materials = fig.materials.map((m) => {
    const rows = o.pulls.filter((p) => p.materialItemId === m.materialItemId && !p.reversalOfId);
    const byNo = new Map<number, typeof rows>();
    for (const r of rows) byNo.set(r.pullNo, [...(byNo.get(r.pullNo) ?? []), r]);
    return {
      materialItemId: m.materialItemId, name: mn.get(m.materialItemId)?.name ?? '—', unitName: mn.get(m.materialItemId)?.unit.name ?? '', qty: fixed(m.qty, 3), value: withCost ? fixed(m.value, 6) : null,
      pulls: [...byNo].map(([pullNo, all]) => {
        // what of the pull is still in the order (a broken part written off leaves the rest as a row of its own); a pull returned whole shows what it was
        const live = all.filter((r) => !reversed.has(r.id));
        // nothing left: show the press as it was (one row per lot; a later row on a lot already seen continues a part-broken one, it is not counted twice)
        const seen = new Set<string>();
        const press = all.filter((r) => (seen.has(r.batchId) ? false : (seen.add(r.batchId), true)));
        const rs = live.length ? live : press;
        return {
          pullNo, qty: fixed(rs.reduce((a: Dec, r) => a.plus(D(r.qty)), ZERO), 3), returned: live.length === 0, gone: live.length === 0 && press.length < all.length,
          lots: rs.map((r) => ({ batchNumber: bn.get(r.batchId) ?? '—', qty: fixed(D(r.qty), 3), unpriced: r.unpriced })),
        };
      }),
    };
  });
  const base: OrderRow = {
    id: o.id, number: o.number, status: o.status, productName: product.name, warehouseName: wh.name, producedQty: o.producedQty ? fixed(D(o.producedQty), 3) : null,
    plannedQty: o.plannedQty ? fixed(D(o.plannedQty), 3) : null, openedAt: o.openedAt.toISOString(), wip: withCost ? fixed(fig.wip, 6) : null, incompleteCost: fig.unpricedLots > 0, wasteNote: o.wasteNote ?? null,
  };
  const undone = new Set((await client.journalEntry.findMany({ where: { reversalOfId: { in: o.costs.flatMap((c) => (c.journalEntryId ? [c.journalEntryId] : [])) } }, select: { reversalOfId: true } })).flatMap((e) => (e.reversalOfId ? [e.reversalOfId] : [])));
  const outBatch = o.outputBatchId ? await client.batch.findUnique({ where: { id: o.outputBatchId } }) : null;
  return {
    ...base, productItemId: o.productItemId, warehouseId: o.warehouseId, outputBatchId: o.outputBatchId, outputBatchNumber: o.outputBatchId ? bn.get(o.outputBatchId) ?? null : null,
    recipeVersionId: o.recipeVersionId, hasVariants: product.hasVariants, variants: product.variants.map((v) => ({ id: v.id, label: v.label })), materials,
    costs: withCost ? o.costs.map((c) => { const mirror = D(c.amount).isNegative(); const done = mirror || (!!c.journalEntryId && undone.has(c.journalEntryId)); return { id: c.id, typeName: tn.get(c.costTypeId) ?? '—', amountBase: fixed(D(c.amountBase), 6), commissionBase: fixed(D(c.commissionBase ?? '0'), 6), day: c.createdAt.toISOString().slice(0, 10), canReverse: !done, reversed: done }; }) : null,
    suggestedPieces: o.status === 'OPEN' ? await suggestPieces(client, o.id) : null,
    recipeOffer: await recipeOffered(client, o.id),
    unitCost: withCost && outBatch && o.producedQty && !D(o.producedQty).isZero() ? fixed(round6(fig.wip.dividedBy(D(o.producedQty))), 6) : null,
  };
}
