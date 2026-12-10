/**
 * `payout.requested` (02 §5.4): a commission or a payslip the order system pays out becomes an expense of level STORE — type «عمولات موظفين» or «رواتب» (the
 * names are settings), source `PAYOUT`, the payout's id as its reference. It carries a ROLE and a period, never a person's name.
 */
import type { Prisma } from '@prisma/client';
import { z } from 'zod';
import type { HandlerInput } from '../links/inbox';
import { todayOf } from '../rates/rates';
import { getSetting } from '../settings/settings';
import { StockError } from '../stock/errors';
import { createExpense } from './expenses';

const payout = z
  .object({
    payout_id: z.string().min(1), kind: z.enum(['COMMISSION', 'PAYSLIP']), store_id: z.string().min(1), wallet_id: z.string().min(1), amount: z.string(), currency: z.string().min(1),
    period: z.string().min(1), role: z.string().min(1),
  })
  .passthrough();

export async function onPayout(tx: Prisma.TransactionClient, ev: HandlerInput): Promise<void> {
  const d = payout.parse(ev.data);
  const name = d.kind === 'COMMISSION' ? await getSetting(tx, 'payout.type.commission') : await getSetting(tx, 'payout.type.payslip');
  const type = await tx.expenseType.findUnique({ where: { name } });
  if (!type) throw new StockError('NOT_FOUND', `نوع المصروف «${name}» مو موجود — أضفه من أنواع المصاريف`);
  const wallet = await tx.wallet.findUnique({ where: { id: d.wallet_id } });
  if (!wallet) throw new StockError('NOT_FOUND', `المحفظة ${d.wallet_id} مو عندنا`);
  if (wallet.currencyCode !== d.currency.trim().toUpperCase()) throw new StockError('BAD_INPUT', `الدفعة بعملة غير عملة المحفظة (${wallet.currencyCode}) — ما بنخمّن التحويل`);
  const today = await todayOf(tx);
  await createExpense(
    tx,
    { expenseTypeId: type.id, amount: d.amount, walletId: wallet.id, level: 'STORE', storeId: d.store_id, method: 'EQUAL', day: today, note: `${d.role} — ${d.period}`, source: 'PAYOUT', sourceRef: d.payout_id },
    null
  );
}
