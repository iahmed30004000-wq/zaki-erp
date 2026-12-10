/**
 * The shared half of every statement event (02 §5.5): the figures of one or more orders become shares per product, and the DIFFERENCE from what was
 * booked before for the same order lines is posted as one entry — «the first time» is simply a difference from nothing, a correction a difference from the
 * last figures, and a replay a difference of zero. The ledger is never rewritten; the share rows are the current figures the entries add up to.
 *
 *     the debit side (the receivable, or the wallet for cash taken by hand) ← INCOME_SALES, per order and product, in the statement's own currency
 */
import type { Prisma, StatementPosting } from '@prisma/client';
import { type LineInput, post } from '../ledger/post';
import { type Dec, D, ZERO, fixed } from '../money/decimal';
import { round6 } from '../money/round';
import { rateFor } from '../rates/rates';
import { StockError } from '../stock/errors';
import { splitNet } from './split';

export interface OrderFigures {
  orderId: string;
  collected: string;
  fee: string;
  lines: { orderItemId: string; itemKey: string; variantKey: string; pieces: number }[];
}

export interface DebitSide { account: 'RECEIVABLE_COURIER' | 'WALLET'; walletId?: string; receivableId?: string }

/** The country of a store, when the ERP knows that country (the order system's are imported once, on request). */
export async function countryOfStore(tx: Prisma.TransactionClient, storeId: string): Promise<string | undefined> {
  const s = await tx.storeMirror.findUnique({ where: { id: storeId }, select: { countryId: true } });
  if (!s?.countryId) return undefined;
  return (await tx.country.findUnique({ where: { id: s.countryId }, select: { id: true } }))?.id;
}

/** Posts the difference of these orders from what the posting already holds, updates the shares, and returns that difference (statement currency). */
export async function applyOrders(
  tx: Prisma.TransactionClient,
  p: { posting: StatementPosting; orders: OrderFigures[]; key: string; day: string; memo: string; debit: DebitSide }
): Promise<{ delta: Dec; deltaBase: Dec; entryId: string | null }> {
  const { posting } = p;
  const cur = posting.currencyCode;
  const answer = await rateFor(tx, p.day, cur);
  if (!answer) throw new StockError('BAD_INPUT', `ما في سعر صرف لـ${cur} بيوم ${p.day} — اكتبه من «أسعار الصرف»`);
  const country = await countryOfStore(tx, posting.storeId);
  const lines: LineInput[] = [];
  let delta: Dec = ZERO;
  let deltaBase: Dec = ZERO;

  for (const o of p.orders) {
    const resolved: { orderItemId: string; itemId: string; variantId: string | null; pieces: number }[] = [];
    for (const l of o.lines) {
      const item = await tx.item.findUnique({ where: { id: l.itemKey }, select: { id: true } });
      if (!item) throw new StockError('NOT_FOUND', `الصنف ${l.itemKey} مو عندنا`);
      const variantId = l.variantKey.trim() || null;
      if (variantId && !(await tx.itemVariant.findFirst({ where: { id: variantId, itemId: item.id }, select: { id: true } }))) throw new StockError('NOT_FOUND', `اللون أو المقاس ${variantId} مو عندنا`);
      resolved.push({ orderItemId: l.orderItemId, itemId: item.id, variantId, pieces: l.pieces });
    }
    const shares = splitNet(o.collected, o.fee, resolved.map((r) => ({ id: r.orderItemId, pieces: r.pieces })));
    const old = await tx.statementShare.findMany({ where: { postingId: posting.id, omsOrderId: o.orderId } });
    const oldBy = new Map(old.map((s) => [s.omsOrderItemId, s]));
    const perItem = new Map<string, { amount: Dec; base: Dec }>();
    const bump = (itemId: string, amount: Dec, base: Dec) => {
      const cur0 = perItem.get(itemId) ?? { amount: ZERO, base: ZERO };
      perItem.set(itemId, { amount: cur0.amount.plus(amount), base: cur0.base.plus(base) });
    };
    for (const r of resolved) {
      const share = shares.find((s) => s.id === r.orderItemId)!;
      const before = oldBy.get(r.orderItemId);
      const base = round6(share.amount.times(answer.rate));
      bump(r.itemId, share.amount.minus(before ? D(before.netAmount) : ZERO), base.minus(before ? D(before.netBase) : ZERO));
      const data = { storeId: posting.storeId, itemId: r.itemId, itemVariantId: r.variantId, pieces: r.pieces, netAmount: fixed(share.amount, 3), netBase: fixed(base, 6) };
      await tx.statementShare.upsert({
        where: { postingId_omsOrderItemId: { postingId: posting.id, omsOrderItemId: r.orderItemId } },
        create: { postingId: posting.id, omsOrderId: o.orderId, omsOrderItemId: r.orderItemId, day: new Date(`${p.day}T00:00:00Z`), ...data },
        update: data,
      });
    }
    // a line the order system no longer sends has no pieces any more: its share goes to zero, as a difference
    for (const s of old) {
      if (resolved.some((r) => r.orderItemId === s.omsOrderItemId)) continue;
      bump(s.itemId, ZERO.minus(D(s.netAmount)), ZERO.minus(D(s.netBase)));
      await tx.statementShare.update({ where: { id: s.id }, data: { pieces: 0, netAmount: '0', netBase: '0' } });
    }
    await tx.statementOrder.upsert({
      where: { postingId_omsOrderId: { postingId: posting.id, omsOrderId: o.orderId } },
      create: { postingId: posting.id, omsOrderId: o.orderId, collected: o.collected, courierFee: o.fee },
      update: { collected: o.collected, courierFee: o.fee },
    });
    const orderRef = (await tx.orderRef.findUnique({ where: { id: o.orderId }, select: { orderNumber: true } }))?.orderNumber ?? o.orderId;
    for (const [itemId, v] of perItem) {
      if (v.amount.isZero()) continue;
      delta = delta.plus(v.amount);
      deltaBase = deltaBase.plus(v.base);
      const dims = { itemId, storeId: posting.storeId, orderRef, ...(country ? { countryId: country } : {}) };
      lines.push(
        { account: p.debit.account, amount: fixed(v.amount, 3), currencyCode: cur, ...(p.debit.walletId ? { walletId: p.debit.walletId } : {}), ...(p.debit.receivableId ? { receivableId: p.debit.receivableId } : {}), ...dims },
        { account: 'INCOME_SALES', amount: fixed(v.amount.negated(), 3), currencyCode: cur, ...dims }
      );
    }
  }
  let entryId: string | null = null;
  if (lines.length > 0) entryId = (await post(tx, { key: p.key, occurredOn: p.day, docType: 'STATEMENT', docId: posting.id, memo: p.memo, createdById: null, lines })).entry.id;

  const orders = await tx.statementOrder.findMany({ where: { postingId: posting.id } });
  const shares = await tx.statementShare.findMany({ where: { postingId: posting.id }, select: { netAmount: true } });
  const total = shares.reduce((a, s) => a.plus(D(s.netAmount)), ZERO);
  const fees = orders.reduce((a, o) => a.plus(D(o.courierFee)), ZERO);
  await tx.statementPosting.update({ where: { id: posting.id }, data: { total: fixed(total, 3), feeTotal: fixed(fees, 3) } });
  return { delta, deltaBase, entryId };
}
