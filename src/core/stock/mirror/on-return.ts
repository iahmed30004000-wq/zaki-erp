/**
 * `stock.return_received` (02 §3.5). What came back is counted by the returns desk: sound, damaged or missing.
 *  - sound into the SAME warehouse: the lots go back to their own batches at their own value (a batch closed at zero opens again);
 *  - sound into ANOTHER warehouse: a new batch there, kind RETURN, with the same unit cost and the same `fifoAt` (moving goods never makes them new);
 *  - damaged or missing: a damage order is opened by itself, PENDING, targeting those lots; the second person chooses «خسارة» or «معوَّض على شركة الشحن».
 * Before an item is counted in a warehouse for the first time nothing is entered: goods back on its shelf will be counted with the rest (`before-opening.ts`).
 */
import type { Prisma, ShipLot } from '@prisma/client';
import { z } from 'zod';
import { audit } from '../../audit/log';
import { nextNumber } from '../../damage/common';
import type { LineInput } from '../../ledger/post';
import { D, fixed } from '../../money/decimal';
import { getSetting } from '../../settings/settings';
import { StockError } from '../errors';
import { writeMove } from '../moves';
import type { HandlerInput } from '../../links/inbox';
import { afterChange } from './after';
import { inTheCount, itemStarted } from './before-opening';
import { type Ctx, contextOf, ensureOrder, mirrorCounter, moveLots, openQty, postLots, putBack, shipLate, stockPair } from './common';

const extra = z.object({ to_warehouse_id: z.string().min(1), sound_qty: z.number().int().nonnegative(), damaged_qty: z.number().int().nonnegative(), missing_qty: z.number().int().nonnegative() });

/** The returned units of a lot become a new batch of the receiving warehouse. */
export async function newReturnBatch(tx: Prisma.TransactionClient, lot: ShipLot, c: Ctx, toWarehouseId: string): Promise<LineInput[]> {
  const source = lot.batchId ? await tx.batch.findUnique({ where: { id: lot.batchId }, select: { fifoAt: true } }) : null;
  const at = new Date();
  const unpriced = !lot.batchId || (D(lot.valueBase).isZero() && lot.unitCostBase === null);
  const [{ n }] = await tx.$queryRaw<{ n: bigint }[]>`SELECT nextval('batch_number_seq') AS n`;
  const number = `${await getSetting(tx, 'stock.batchPrefix')}${String(n).padStart(6, '0')}`;
  const b = await tx.batch.create({
    data: {
      number, itemId: lot.itemId, warehouseId: toWarehouseId, kind: 'RETURN', status: 'OPEN', receivedAt: at, fifoAt: source?.fifoAt ?? at, qtyIn: fixed(D(lot.qty), 3), qtyOnHand: fixed(D(lot.qty), 3),
      valueBase: fixed(D(lot.valueBase), 6), sourceBatchId: lot.batchId, note: `مرتجع ${c.e.order_number ?? ''}`.trim(), costPending: unpriced, createdById: null,
    },
  });
  if (lot.itemVariantId) await tx.batchVariantQty.create({ data: { batchId: b.id, itemVariantId: lot.itemVariantId, qtyIn: fixed(D(lot.qty), 3), qtyOnHand: fixed(D(lot.qty), 3) } });
  await writeMove(tx, { at, warehouseId: toWarehouseId, itemId: lot.itemId, itemVariantId: lot.itemVariantId, batchId: b.id, type: 'RETURN', qty: D(lot.qty), valueBase: D(lot.valueBase), docType: 'ORDER', docId: lot.orderId, orderRef: c.e.order_number ?? null, key: `return:${c.evKey}:${lot.id}`, userId: null });
  return stockPair(tx, { itemId: lot.itemId, warehouseId: toWarehouseId, batchId: b.id }, c.item.kind, D(lot.valueBase), c.e.order_number ?? null, false);
}

export async function onReturn(tx: Prisma.TransactionClient, ev: HandlerInput): Promise<void> {
  const c = await contextOf(tx, ev);
  const x = extra.parse(ev.data);
  if (x.sound_qty + x.damaged_qty + x.missing_qty !== c.e.qty) throw new StockError('BAD_INPUT', 'مجموع المرتجع مو مساوي للكمية');
  await tx.warehouse.findUniqueOrThrow({ where: { id: x.to_warehouse_id }, select: { id: true } });
  const known = await ensureOrder(tx, c);
  await mirrorCounter(tx, c, { shipped: -c.e.qty });

  // units the ERP never saw leave the shelf now, so there is something to give back
  const open = await openQty(tx, c.e.order_item_id);
  const all = D(String(c.e.qty));
  if (open.lessThan(all)) await shipLate(tx, c, all.minus(open), known);

  const lines: LineInput[] = [];
  if (x.sound_qty > 0) {
    const { moved } = await moveLots(tx, { orderItemId: c.e.order_item_id, from: 'SHIPPED', to: 'RETURNED', qty: D(String(x.sound_qty)) });
    // goods the books never held, on a shelf that is not counted yet (or was counted with them on it): the count has them
    const counted = !(await itemStarted(tx, x.to_warehouse_id, c.item.id)) || (await inTheCount(tx, x.to_warehouse_id, c.item.id, c.receivedAt));
    for (const lot of moved) {
      if (!lot.batchId && counted) continue;
      if (lot.batchId && lot.warehouseId === x.to_warehouse_id) lines.push(...(await putBack(tx, lot, c, 'RETURN')));
      else lines.push(...(await newReturnBatch(tx, lot, c, x.to_warehouse_id)));
    }
  }
  const lost = x.damaged_qty + x.missing_qty;
  if (lost > 0 && !(await itemStarted(tx, c.e.warehouse_id, c.item.id))) {
    await moveLots(tx, { orderItemId: c.e.order_item_id, from: 'SHIPPED', to: 'LOST', qty: D(String(lost)) }); // nothing in the books to write off
  } else if (lost > 0) {
    const reasonName = await getSetting(tx, 'damage.returnReason');
    const reason = (await tx.damageReason.findFirst({ where: { name: reasonName, isActive: true } })) ?? (await tx.damageReason.findFirst({ where: { isActive: true }, orderBy: { sortOrder: 'asc' } }));
    if (!reason) throw new StockError('NOT_FOUND', 'ما في سبب إتلاف شغّال لمرتجع تالف — ضيف واحد من «أسباب الإتلاف»');
    const order = await tx.damageOrder.create({
      data: {
        number: await nextNumber(tx, 'damage_number_seq', await getSetting(tx, 'damage.numberPrefix')), targetKind: 'RETURNED_LOTS', warehouseId: c.e.warehouse_id, itemId: c.item.id, itemVariantId: c.variantId,
        qty: fixed(D(String(lost)), 3), reasonId: reason.id, note: `مرتجع ${c.e.order_number ?? ''}: تالف ${x.damaged_qty}، ناقص ${x.missing_qty}`.trim(), requestedById: 'system',
      },
    });
    await moveLots(tx, { orderItemId: c.e.order_item_id, from: 'SHIPPED', to: 'DAMAGED', qty: D(String(lost)), patch: { damageOrderId: order.id } });
    await audit(tx, { userId: null, action: 'damage.open_from_return', entity: 'DamageOrder', entityId: order.id, after: { number: order.number, qty: lost } });
  }
  await postLots(tx, { key: `return:${c.evKey}`, orderId: c.e.order_id, memo: `${c.e.order_number ?? c.e.order_id} — مرتجع`, lines });
  await afterChange(tx, [c.item.id]);
}
