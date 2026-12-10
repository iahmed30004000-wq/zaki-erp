/**
 * `expense.recorded` / `expense.voided` from the order system (02 §5.4): a store expense typed there is booked here at level STORE, tagged with its store and
 * country, from the wallet its user picked, with source `STORE` and the order system's id (one id, one expense). Voided → the same reversal an owner's void makes.
 * An expense typed in the ERP is never sent back.
 */
import type { Prisma } from '@prisma/client';
import { z } from 'zod';
import type { HandlerInput } from '../links/inbox';
import { StockError } from '../stock/errors';
import { createExpense, voidExpense } from './expenses';

const recorded = z
  .object({
    expense_id: z.string().min(1), store_id: z.string().min(1), type_id: z.string().min(1), amount: z.string(), currency: z.string().min(1), wallet_id: z.string().min(1),
    commission_amount: z.string().optional(), occurred_on: z.string().min(8), note: z.string().nullable().optional(),
  })
  .passthrough();
const voided = z.object({ expense_id: z.string().min(1) }).passthrough();

export const OMS_EXPENSE_SOURCE = 'STORE';

export async function onExpenseRecorded(tx: Prisma.TransactionClient, ev: HandlerInput): Promise<void> {
  const d = recorded.parse(ev.data);
  const wallet = await tx.wallet.findUnique({ where: { id: d.wallet_id } });
  if (!wallet) throw new StockError('NOT_FOUND', `المحفظة ${d.wallet_id} مو عندنا`);
  if (wallet.currencyCode !== d.currency.trim().toUpperCase()) throw new StockError('BAD_INPUT', `المصروف بعملة غير عملة المحفظة (${wallet.currencyCode}) — ما بنخمّن التحويل`);
  if (!(await tx.expenseType.findUnique({ where: { id: d.type_id } }))) throw new StockError('NOT_FOUND', `نوع المصروف ${d.type_id} مو عندنا`);
  await createExpense(
    tx,
    {
      expenseTypeId: d.type_id, amount: d.amount, walletId: wallet.id, commission: d.commission_amount ?? '0', level: 'STORE', storeId: d.store_id, method: 'EQUAL',
      day: d.occurred_on.slice(0, 10), note: d.note ?? undefined, source: OMS_EXPENSE_SOURCE, sourceRef: d.expense_id,
    },
    null
  );
}

export async function onExpenseVoided(tx: Prisma.TransactionClient, ev: HandlerInput): Promise<void> {
  const d = voided.parse(ev.data);
  const e = await tx.expense.findUnique({ where: { source_sourceRef: { source: OMS_EXPENSE_SOURCE, sourceRef: d.expense_id } } });
  if (!e) throw new StockError('NOT_FOUND', `المصروف ${d.expense_id} ما انسجّل عنا لنلغيه`);
  await voidExpense(tx, e.id, 'ألغاه نظام الطلبات', null);
}
