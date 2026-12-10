/**
 * `collection.recorded`: cash taken by hand for an order that has no courier. No statement and no receivable: the money lands in the wallet the order system's
 * user picked, split over the order's products by delivered pieces (`WALLET ← INCOME_SALES`). It still leaves its shares, so the sales basis counts it.
 */
import type { Prisma } from '@prisma/client';
import { z } from 'zod';
import type { HandlerInput } from '../links/inbox';
import { D, fixed } from '../money/decimal';
import { todayOf } from '../rates/rates';
import { StockError } from '../stock/errors';
import { assertRealDay } from '../wallets/dates';
import { applyOrders } from './apply';
import { lineSchema } from './on-matched';

const schema = z
  .object({
    order_id: z.string().min(1), store_id: z.string().min(1), wallet_id: z.string().min(1), amount: z.string().regex(/^\d+(\.\d+)?$/), currency: z.string().min(1),
    occurred_on: z.string().min(8), lines: z.array(lineSchema),
  })
  .passthrough();

export async function onCollection(tx: Prisma.TransactionClient, ev: HandlerInput): Promise<void> {
  const d = schema.parse(ev.data);
  const cur = d.currency.trim().toUpperCase();
  if (!(await tx.storeMirror.findUnique({ where: { id: d.store_id }, select: { id: true } }))) throw new StockError('NOT_FOUND', `المتجر ${d.store_id} مو عندنا`);
  const wallet = await tx.wallet.findUnique({ where: { id: d.wallet_id } });
  if (!wallet) throw new StockError('NOT_FOUND', `المحفظة ${d.wallet_id} مو عندنا`);
  if (!wallet.isActive) throw new StockError('NOT_ALLOWED', `المحفظة «${wallet.name}» موقوفة`);
  if (wallet.currencyCode !== cur) throw new StockError('BAD_INPUT', `التحصيل بعملة غير عملة المحفظة (${wallet.currencyCode}) — ما بنخمّن التحويل`);
  const today = await todayOf(tx);
  const day = await assertRealDay(tx, d.occurred_on.slice(0, 10) > today ? today : d.occurred_on.slice(0, 10));
  const posting = await tx.statementPosting.create({
    data: {
      omsStatementId: `collection:${ev.key}`, kind: 'COLLECTION', storeId: d.store_id, courierCode: '', courierName: '', currencyCode: cur, total: '0', state: 'APPROVED',
      matchedOn: new Date(`${day}T00:00:00Z`), approvedOn: new Date(`${day}T00:00:00Z`),
    },
  });
  await applyOrders(tx, {
    posting, key: `collection:${ev.key}`, day, memo: `تحصيل يدوي — ${d.order_id}`, debit: { account: 'WALLET', walletId: wallet.id },
    orders: [{ orderId: d.order_id, collected: d.amount, fee: '0', lines: d.lines.map((l) => ({ orderItemId: l.order_item_id, itemKey: l.item_key, variantKey: l.variant_key, pieces: l.delivered_pieces })) }],
  });
  await tx.statementPosting.update({ where: { id: posting.id }, data: { receivedTotal: fixed(D((await tx.statementPosting.findUniqueOrThrow({ where: { id: posting.id } })).total), 3) } });
}
