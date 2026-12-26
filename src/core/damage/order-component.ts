/**
 * A component broke inside an OPEN assembly order (decision 1 of 26/12, target ORDER_COMPONENT): only that component is written off, at its own batch's
 * cost, out of the order's WIP; a new pull replaces it. The broken units are taken from the order's live pulls of that material, oldest first (the order
 * pulled FIFO, so its oldest lots are the first ones used).
 *
 * The pulls stay append-only: a pull row the damage reaches is reversed by a row pointing at it (as «رجّع» does), and when only part of it broke, the
 * rest stays in the order as a new row with the same lot, quantity and value less the broken share. The order's WIP is always Σ its rows (`orderFigures`).
 */
import type { AssemblyPull, AssemblyReprice, Prisma, PrismaClient } from '@prisma/client';
import { type Dec, D, ZERO, sum } from '../money/decimal';
import { round6 } from '../money/round';
import { StockError } from '../stock/errors';

type Client = PrismaClient | Prisma.TransactionClient;

export interface ComponentPiece {
  pull: AssemblyPull;
  /** What the row holds now: its value plus any re-pricing of its lot. */
  total: Dec;
  take: Dec;
  /** The broken units' share of `total`, at the lot's own cost. */
  share: Dec;
}

/** What of a material is in an order now: pulled less returned (and less written off). */
export async function inOrder(client: Client, orderId: string, materialItemId: string): Promise<Dec> {
  const a = await client.assemblyPull.aggregate({ where: { assemblyOrderId: orderId, materialItemId }, _sum: { qty: true } });
  return D(a._sum.qty ?? '0');
}

/** What waiting damage requests already hold of a material in an order. */
export async function heldInOrder(client: Client, orderId: string, materialItemId: string): Promise<Dec> {
  const a = await client.damageOrder.aggregate({ where: { targetKind: 'ORDER_COMPONENT', status: 'PENDING', assemblyOrderId: orderId, componentItemId: materialItemId }, _sum: { qty: true } });
  return D(a._sum.qty ?? '0');
}

/** The pull rows the broken units come from, oldest first. Refuses a lot taken with no price and not priced since, and a quantity the order no longer holds. */
export async function planPieces(client: Client, orderId: string, materialItemId: string, qty: Dec): Promise<ComponentPiece[]> {
  const pulls: (AssemblyPull & { reprice: AssemblyReprice[] })[] = await client.assemblyPull.findMany({ where: { assemblyOrderId: orderId, materialItemId }, include: { reprice: true }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] });
  const reversed = new Set(pulls.flatMap((p) => (p.reversalOfId ? [p.reversalOfId] : [])));
  // oldest first by the press and then the lot's own FIFO place, so a row that continues a part-broken one keeps that row's place
  const lots = new Map((await client.batch.findMany({ where: { id: { in: [...new Set(pulls.map((p) => p.batchId))] } }, select: { id: true, fifoAt: true, number: true } })).map((b) => [b.id, b]));
  const place = (p: AssemblyPull) => [p.pullNo, lots.get(p.batchId)?.fifoAt.getTime() ?? 0, lots.get(p.batchId)?.number ?? ''] as const;
  const live = pulls
    .filter((p) => !p.reversalOfId && !reversed.has(p.id) && D(p.qty).greaterThan(ZERO))
    .sort((a, b) => { const x = place(a), y = place(b); return x[0] - y[0] || x[1] - y[1] || (x[2] < y[2] ? -1 : x[2] > y[2] ? 1 : 0); });
  const out: ComponentPiece[] = [];
  let left = qty;
  for (const p of live) {
    if (!left.greaterThan(ZERO)) break;
    if (p.unpriced && p.reprice.length === 0) throw new StockError('NOT_ALLOWED', 'المكوّن انسحب من دفعة بدون سعر — سعّر الدفعة أول وبعدين اعتمد');
    const have = D(p.qty);
    const take = left.lessThan(have) ? left : have;
    const total = D(p.valueBase).plus(sum(p.reprice.map((r) => D(r.valueBase))));
    const share = take.equals(have) ? total : round6(total.times(take).dividedBy(have));
    out.push({ pull: p, total, take, share });
    left = left.minus(take);
  }
  if (left.greaterThan(ZERO)) throw new StockError('NOT_ENOUGH', 'اللي بالأمر من هالمكوّن صار أقل من الكمية — يمكن انرجّع منه');
  return out;
}
