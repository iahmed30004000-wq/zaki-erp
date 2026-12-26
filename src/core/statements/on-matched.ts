/**
 * `statement.matched`: every line of a courier's statement has a verdict. The ERP books «مستحق على شركة الشحن» (`RECEIVABLE_COURIER ← INCOME_SALES`, net of the
 * courier's fee, split per product by delivered pieces). The same event again, or the figures sent anew while the statement is not yet approved, only books the
 * difference. Never a customer field: the orders are ids.
 */
import { randomUUID } from 'node:crypto';
import type { Prisma, StatementPosting } from '@prisma/client';
import { z } from 'zod';
import type { HandlerInput } from '../links/inbox';
import { D, fixed } from '../money/decimal';
import { rateFor, todayOf } from '../rates/rates';
import { getSetting } from '../settings/settings';
import { nextNumber } from '../damage/common';
import { StockError } from '../stock/errors';
import { type OrderFigures, applyOrders } from './apply';
import { netOf } from './split';
import { lockPosting } from './offset';

const money = z.string().regex(/^\d+(\.\d+)?$/);
export const lineSchema = z.object({ order_item_id: z.string().min(1), item_key: z.string().min(1), variant_key: z.string(), delivered_pieces: z.number().int().nonnegative() });
export const orderSchema = z.object({ order_id: z.string().min(1), collected: money, courier_fee: money, lines: z.array(lineSchema) });
/** A statement of parcels that carry no money (all returned) is told with no orders and a total of 0: it is booked as an empty receivable, never refused (a refused fact would stop the whole link). */
export const matchedSchema = z
  .object({
    statement_id: z.string().min(1), store_id: z.string().min(1), courier_code: z.string().min(1), courier_name: z.string().min(1), currency: z.string().min(1),
    total: z.string().regex(/^-?\d+(\.\d+)?$/), orders: z.array(orderSchema),
  })
  .passthrough();
export type Matched = z.infer<typeof matchedSchema>;

export const figuresOf = (o: z.infer<typeof orderSchema>): OrderFigures => ({
  orderId: o.order_id, collected: o.collected, fee: o.courier_fee,
  lines: o.lines.map((l) => ({ orderItemId: l.order_item_id, itemKey: l.item_key, variantKey: l.variant_key, pieces: l.delivered_pieces })),
});

/** Books a statement for the first time, or the difference of a statement already booked. Returns the posting. */
export async function bookMatched(tx: Prisma.TransactionClient, d: Matched, evKey: string): Promise<StatementPosting> {
  const cur = d.currency.trim().toUpperCase();
  const sum = d.orders.reduce((a, o) => a.plus(netOf(o.collected, o.courier_fee)), D('0'));
  if (!sum.equals(D(d.total))) throw new StockError('BAD_INPUT', `مجموع الكشف ${d.total} مو نفس مجموع طلباته ${fixed(sum, 3)} — ما بنسجّله لحد ما تتصلّح الأرقام`);
  if (!(await tx.storeMirror.findUnique({ where: { id: d.store_id }, select: { id: true } }))) throw new StockError('NOT_FOUND', `المتجر ${d.store_id} مو عندنا`);
  const day = await todayOf(tx);
  if (!(await rateFor(tx, day, cur))) throw new StockError('BAD_INPUT', `ما في سعر صرف لـ${cur} — اكتبه من «أسعار الصرف»`);

  let posting = await tx.statementPosting.findUnique({ where: { omsStatementId: d.statement_id } });
  if (!posting) {
    const postingId = randomUUID();
    const receivable = await tx.receivable.create({
      data: {
        number: await nextNumber(tx, 'receivable_number_seq', await getSetting(tx, 'receivables.numberPrefix')), kind: 'COURIER_STATEMENT', debtorKind: 'COURIER', debtorRef: d.courier_name,
        storeId: d.store_id, currencyCode: cur, amount: '0', amountBase: '0', docType: 'STATEMENT', docId: postingId, openedOn: new Date(`${day}T00:00:00Z`),
      },
    });
    posting = await tx.statementPosting.create({
      data: {
        id: postingId, omsStatementId: d.statement_id, kind: 'STATEMENT', storeId: d.store_id, courierCode: d.courier_code, courierName: d.courier_name, currencyCode: cur, total: '0', state: 'MATCHED',
        receivableId: receivable.id, matchedOn: new Date(`${day}T00:00:00Z`),
      },
    });
  } else {
    posting = await lockPosting(tx, posting.id); // an offset of the same statement waits (its total changes here)
    if (posting.currencyCode !== cur) throw new StockError('BAD_INPUT', 'عملة الكشف تغيّرت عن اللي انسجّل أول مرة');
  }
  const r = await applyOrders(tx, {
    posting, orders: d.orders.map(figuresOf), key: `statement:${posting.id}:${evKey}`, day, memo: `كشف ${d.courier_name} — ${d.statement_id}`,
    debit: { account: 'RECEIVABLE_COURIER', ...(posting.receivableId ? { receivableId: posting.receivableId } : {}) },
  });
  await syncReceivable(tx, posting.id, r.delta, r.deltaBase, evKey, day);
  return (await tx.statementPosting.findUniqueOrThrow({ where: { id: posting.id } }));
}

/**
 * Brings the receivable of a statement in step with a difference the ledger has just booked: while the statement is still open the receivable itself follows;
 * after approval (the receivable is closed) the difference becomes a receivable of its own — owed to us when positive, owed back to the courier when negative.
 */
export async function syncReceivable(tx: Prisma.TransactionClient, postingId: string, delta: ReturnType<typeof D>, deltaBase: ReturnType<typeof D>, evKey: string, day: string): Promise<void> {
  if (delta.isZero() && deltaBase.isZero()) return;
  const p = await tx.statementPosting.findUniqueOrThrow({ where: { id: postingId } });
  if (p.state === 'MATCHED' && p.receivableId) {
    const r = await tx.receivable.findUniqueOrThrow({ where: { id: p.receivableId } });
    await tx.receivable.update({ where: { id: r.id }, data: { amount: fixed(D(r.amount).plus(delta), 3), amountBase: fixed(D(r.amountBase).plus(deltaBase), 6) } });
    return;
  }
  const first = await tx.receivable.findFirst({ where: { docType: 'STATEMENT_CORRECTION', docId: `${p.id}:${evKey}` } });
  if (first) return;
  await tx.receivable.create({
    data: {
      number: await nextNumber(tx, 'receivable_number_seq', await getSetting(tx, 'receivables.numberPrefix')), kind: 'COURIER_STATEMENT', debtorKind: 'COURIER', debtorRef: p.courierName,
      storeId: p.storeId, currencyCode: p.currencyCode, amount: fixed(delta, 3), amountBase: fixed(deltaBase, 6), docType: 'STATEMENT_CORRECTION', docId: `${p.id}:${evKey}`, openedOn: new Date(`${day}T00:00:00Z`),
    },
  });
}

export async function onMatched(tx: Prisma.TransactionClient, ev: HandlerInput): Promise<void> {
  await bookMatched(tx, matchedSchema.parse(ev.data), ev.key);
}
