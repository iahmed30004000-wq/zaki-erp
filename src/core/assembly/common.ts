/**
 * What an assembly order holds at any moment, read from its own rows (02 §4.5):
 *   WIP = Σ pulls (a return is a negative row) + Σ re-pricings + Σ costs (amount + commission, in base).
 * Each part was posted to the ledger as it happened, so this number is what the WIP account holds for the order.
 */
import type { Prisma, PrismaClient } from '@prisma/client';
import { type Dec, D, ZERO, fixed, sum } from '../money/decimal';
import { round3 } from '../money/round';
import { StockError } from '../stock/errors';

type Client = PrismaClient | Prisma.TransactionClient;

export interface OrderFigures {
  pulledValue: Dec;
  repriceValue: Dec;
  costValue: Dec;
  wip: Dec;
  /** A lot taken with no price and not priced since: the order's cost is incomplete. */
  unpricedLots: number;
  /** Net per material: what is in the order now (pulled minus returned). */
  materials: { materialItemId: string; qty: Dec; value: Dec }[];
}

export async function orderFigures(client: Client, orderId: string): Promise<OrderFigures> {
  const [pulls, reprices, costs] = await Promise.all([
    client.assemblyPull.findMany({ where: { assemblyOrderId: orderId }, orderBy: { createdAt: 'asc' } }),
    client.assemblyReprice.findMany({ where: { assemblyOrderId: orderId } }),
    client.assemblyCost.findMany({ where: { assemblyOrderId: orderId } }),
  ]);
  const repricedPulls = new Set(reprices.map((r) => r.pullId));
  const reversed = new Set(pulls.flatMap((p) => (p.reversalOfId ? [p.reversalOfId] : [])));
  const byMaterial = new Map<string, { qty: Dec; value: Dec }>();
  for (const p of pulls) {
    const m = byMaterial.get(p.materialItemId) ?? { qty: ZERO, value: ZERO };
    m.qty = m.qty.plus(D(p.qty));
    m.value = m.value.plus(D(p.valueBase));
    byMaterial.set(p.materialItemId, m);
  }
  for (const r of reprices) {
    const pull = pulls.find((p) => p.id === r.pullId);
    if (!pull) continue;
    const m = byMaterial.get(pull.materialItemId)!;
    m.value = m.value.plus(D(r.valueBase));
  }
  const pulledValue = sum(pulls.map((p) => D(p.valueBase)));
  const repriceValue = sum(reprices.map((r) => D(r.valueBase)));
  const costValue = sum(costs.map((c) => D(c.amountBase).plus(D(c.commissionBase ?? '0'))));
  return {
    pulledValue, repriceValue, costValue, wip: pulledValue.plus(repriceValue).plus(costValue),
    unpricedLots: pulls.filter((p) => p.unpriced && !p.reversalOfId && !reversed.has(p.id) && !repricedPulls.has(p.id)).length,
    materials: [...byMaterial].filter(([, m]) => !m.qty.isZero() || !m.value.isZero()).map(([materialItemId, m]) => ({ materialItemId, qty: m.qty, value: m.value })),
  };
}

/** Locks the order row for the rest of the transaction and returns it; refuses a missing one. */
export async function lockOrder(tx: Prisma.TransactionClient, orderId: string) {
  await tx.$executeRaw`SELECT id FROM assembly_order WHERE id = ${orderId} FOR UPDATE`;
  const order = await tx.assemblyOrder.findUnique({ where: { id: orderId } });
  if (!order) throw new StockError('NOT_FOUND', 'أمر التجميع مو موجود');
  return order;
}

export function mustBeOpen(order: { status: string }) {
  if (order.status !== 'OPEN') throw new StockError('NOT_ALLOWED', order.status === 'DONE' ? 'أمر التجميع خلص' : 'أمر التجميع ملغي');
}

export const six = (v: Dec) => fixed(v, 6);

/** The two figures of a ledger line that moves stock value: the three-place `amount` (never zero) and the exact six-place base value. */
export function valueLine(value: Dec): { amount: string; baseAmount: string } {
  const a = value.abs();
  let r = round3(a);
  if (r.isZero()) r = D('0.001');
  const sign = value.isNegative() ? -1 : 1;
  return { amount: fixed(sign < 0 ? r.negated() : r, 3), baseAmount: fixed(value, 6) };
}
