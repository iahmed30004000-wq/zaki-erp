'use server';

import { revalidatePath } from 'next/cache';
import { requirePermission } from '@/core/auth/guard';
import { payNegativeReceivable, settleReceivable } from '@/core/damage/settle';
import { db } from '@/core/db';
import { LedgerError } from '@/core/ledger/errors';
import { StockError } from '@/core/stock/errors';
import { WalletError } from '@/core/wallets/errors';

export interface ReceivableState {
  error?: string;
  ok?: boolean;
  /** The save worked but something waits (the exchange rate): said to the person before the sheet closes. */
  note?: string;
}

const text = (fd: FormData, k: string) => String(fd.get(k) ?? '').trim();

/** «استلمت التعويض»: the money lands in a wallet and the claim closes. */
export async function settleAction(id: string, _prev: ReceivableState, fd: FormData): Promise<ReceivableState> {
  const me = await requirePermission('receivables.settle');
  let note: string | undefined;
  try {
    note = (await settleReceivable(db, { receivableId: id, walletId: text(fd, 'walletId'), amount: text(fd, 'amount'), day: text(fd, 'day') }, me.id)).pendingRate ?? undefined;
  } catch (e) {
    if (e instanceof StockError || e instanceof WalletError || e instanceof LedgerError) return { error: e.message };
    throw e;
  }
  revalidatePath('/money/receivables');
  revalidatePath('/money/wallets');
  return { ok: true, note };
}

/** «سدّ المستحق السالب»: what we owe back to a courier leaves a wallet and the claim closes (one opposite entry, nothing deleted). */
export async function payNegativeAction(id: string, _prev: ReceivableState, fd: FormData): Promise<ReceivableState> {
  const me = await requirePermission('receivables.settle');
  let note: string | undefined;
  try {
    note = (await payNegativeReceivable(db, { receivableId: id, walletId: text(fd, 'walletId'), day: text(fd, 'day') }, me.id)).pendingRate ?? undefined;
  } catch (e) {
    if (e instanceof StockError || e instanceof WalletError || e instanceof LedgerError) return { error: e.message };
    throw e;
  }
  revalidatePath('/money/receivables');
  revalidatePath('/money/wallets');
  return { ok: true, note };
}
