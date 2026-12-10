'use server';

import { revalidatePath } from 'next/cache';
import { requirePermission } from '@/core/auth/guard';
import { settleReceivable } from '@/core/damage/settle';
import { db } from '@/core/db';
import { LedgerError } from '@/core/ledger/errors';
import { StockError } from '@/core/stock/errors';
import { WalletError } from '@/core/wallets/errors';

export interface ReceivableState {
  error?: string;
  ok?: boolean;
}

const text = (fd: FormData, k: string) => String(fd.get(k) ?? '').trim();

/** «استلمت التعويض»: the money lands in a wallet and the claim closes. */
export async function settleAction(id: string, _prev: ReceivableState, fd: FormData): Promise<ReceivableState> {
  const me = await requirePermission('receivables.settle');
  try {
    await settleReceivable(db, { receivableId: id, walletId: text(fd, 'walletId'), amount: text(fd, 'amount'), day: text(fd, 'day') }, me.id);
  } catch (e) {
    if (e instanceof StockError || e instanceof WalletError || e instanceof LedgerError) return { error: e.message };
    throw e;
  }
  revalidatePath('/money/receivables');
  revalidatePath('/money/wallets');
  return { ok: true };
}
