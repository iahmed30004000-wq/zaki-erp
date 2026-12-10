/**
 * A lot taken into an order while it had no price, priced afterwards (the first price of a «بدون سعر» batch, `stock/pricing.ts`): the share of the units the
 * order took reaches the order instead of falling into the price-difference expense.
 *   · order still open  → `WIP ← STOCK_MATERIALS` (the WIP rises, the unit cost at «جاهز» includes it);
 *   · order finished    → `STOCK_FINISHED ← STOCK_MATERIALS`: the units of its output batch still there carry their part (`valueBase` rises), the part of
 *     units already gone is booked as a price difference like any late price. When no lot of the order is unpriced any more the output batch is priced
 *     (`costPending` is cleared — the database allows that one way).
 * A row `AssemblyReprice` records each share; nothing is edited.
 */
import type { Prisma } from '@prisma/client';
import { post } from '../ledger/post';
import { type Dec, D, ZERO, fixed } from '../money/decimal';
import { round3 } from '../money/round';
import { baseCurrency } from '../rates/rates';
import { takeValue } from '../stock/fifo';
import { valueLine } from './common';

export type BookDifference = (tx: Prisma.TransactionClient, a: { batch: { id: string; itemId: string; warehouseId: string; number: string }; itemKind: string; share: Dec; day: string; key: string; userId: string | null }) => Promise<void>;

/** Returns the total of the shares given to orders; the caller books only the rest of the used share as a difference. */
export async function repriceAssemblyPulls(tx: Prisma.TransactionClient, a: { batch: { id: string; qtyIn: Dec | string; itemId: string }; total: Dec; day: string; userId: string | null; book: BookDifference }): Promise<Dec> {
  const pulls = await tx.assemblyPull.findMany({ where: { batchId: a.batch.id, unpriced: true, reversalOfId: null }, include: { reprice: true }, orderBy: { createdAt: 'asc' } });
  const reversed = new Set((await tx.assemblyPull.findMany({ where: { reversalOfId: { in: pulls.map((p) => p.id) } }, select: { reversalOfId: true } })).map((r) => r.reversalOfId));
  const cur = await baseCurrency(tx);
  let given: Dec = ZERO;
  const touched = new Set<string>();
  for (const p of pulls) {
    if (reversed.has(p.id) || p.reprice.length > 0) continue;
    const share = round3(a.total.times(D(p.qty)).dividedBy(D(a.batch.qtyIn)));
    if (share.lessThanOrEqualTo(ZERO)) continue;
    const order = await tx.assemblyOrder.findUniqueOrThrow({ where: { id: p.assemblyOrderId } });
    const dims = { warehouseId: order.warehouseId, itemId: p.materialItemId, batchId: p.batchId };
    const v = valueLine(share);
    const to = order.status === 'OPEN' ? ('WIP' as const) : ('STOCK_FINISHED' as const);
    const { entry } = await post(tx, {
      key: `assembly-reprice:${p.id}`, occurredOn: a.day, docType: 'ASSEMBLY', docId: order.id, memo: `${order.number} — سعر مكوّن وصل بعد السحب`, createdById: a.userId,
      lines: [
        { account: to, amount: v.amount, baseAmount: v.baseAmount, currencyCode: cur, ...dims, assemblyOrderId: order.id },
        { account: 'STOCK_MATERIALS', amount: `-${v.amount}`, baseAmount: `-${v.baseAmount}`, currencyCode: cur, ...dims },
      ],
    });
    await tx.assemblyReprice.create({ data: { assemblyOrderId: order.id, pullId: p.id, valueBase: fixed(share, 6), journalEntryId: entry.id } });
    given = given.plus(share);
    if (order.status === 'DONE' && order.outputBatchId) {
      const out = await tx.batch.findUniqueOrThrow({ where: { id: order.outputBatchId } });
      const left = takeValue(share, out.qtyIn, out.qtyOnHand);
      await tx.batch.update({ where: { id: out.id }, data: { valueBase: fixed(D(out.valueBase).plus(left), 6) } });
      const gone = share.minus(left);
      const product = await tx.item.findUniqueOrThrow({ where: { id: out.itemId } });
      if (gone.greaterThan(ZERO)) await a.book(tx, { batch: out, itemKind: product.kind, share: round3(gone), day: a.day, key: `assembly-reprice-diff:${p.id}`, userId: a.userId });
      touched.add(order.id);
    }
  }
  for (const orderId of touched) {
    const order = await tx.assemblyOrder.findUniqueOrThrow({ where: { id: orderId } });
    const rest = await tx.assemblyPull.findMany({ where: { assemblyOrderId: orderId, unpriced: true, reversalOfId: null }, include: { reprice: true } });
    const back = new Set((await tx.assemblyPull.findMany({ where: { assemblyOrderId: orderId, reversalOfId: { not: null } }, select: { reversalOfId: true } })).map((r) => r.reversalOfId));
    const missing = rest.filter((p) => !back.has(p.id) && p.reprice.length === 0 && p.batchId !== a.batch.id).length;
    if (missing === 0 && order.outputBatchId) await tx.batch.update({ where: { id: order.outputBatchId }, data: { costPending: false } });
  }
  return given;
}
