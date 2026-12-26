/**
 * `statement.order_corrected` («استلام جزئي» after approval, «صلّح الطلب»): the new full figures of ONE order. The ERP posts only the difference as its own
 * entry and never rewrites the first. Before approval the receivable follows; after it the difference is a receivable of its own (`syncReceivable`).
 */
import type { Prisma } from '@prisma/client';
import { z } from 'zod';
import type { HandlerInput } from '../links/inbox';
import { todayOf } from '../rates/rates';
import { StockError } from '../stock/errors';
import { applyOrders } from './apply';
import { lineSchema, syncReceivable } from './on-matched';
import { lockPosting } from './offset';

const money = z.string().regex(/^\d+(\.\d+)?$/);
export const correctedSchema = z.object({ statement_id: z.string().min(1), order_id: z.string().min(1), collected: money, courier_fee: money, lines: z.array(lineSchema) }).passthrough();

export async function onCorrected(tx: Prisma.TransactionClient, ev: HandlerInput): Promise<void> {
  const d = correctedSchema.parse(ev.data);
  const found = await tx.statementPosting.findUnique({ where: { omsStatementId: d.statement_id } });
  if (!found) throw new StockError('NOT_FOUND', `الكشف ${d.statement_id} ما انسجّل عنا — الأرقام المصلّحة بتستنى`);
  const posting = await lockPosting(tx, found.id); // an offset or an approval of the same statement waits (its total changes here)
  const day = await todayOf(tx);
  const r = await applyOrders(tx, {
    posting, key: `statement:${posting.id}:${ev.key}`, day, memo: `تصحيح طلب بكشف ${posting.courierName} — ${d.statement_id}`,
    orders: [{ orderId: d.order_id, collected: d.collected, fee: d.courier_fee, lines: d.lines.map((l) => ({ orderItemId: l.order_item_id, itemKey: l.item_key, variantKey: l.variant_key, pieces: l.delivered_pieces })) }],
    debit: { account: 'RECEIVABLE_COURIER', ...(posting.receivableId ? { receivableId: posting.receivableId } : {}) },
  });
  await syncReceivable(tx, posting.id, r.delta, r.deltaBase, ev.key, day);
}
