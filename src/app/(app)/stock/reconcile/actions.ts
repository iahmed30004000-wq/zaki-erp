'use server';

import { revalidatePath } from 'next/cache';
import { requirePermission } from '@/core/auth/guard';
import { db } from '@/core/db';
import { StockError } from '@/core/stock/errors';
import { closeDiff, reconcileStock } from '@/core/stock/reconcile';

export interface ReconState {
  error?: string;
  ok?: boolean;
  /** What the check found, in a sentence. */
  said?: string;
}

/** «افحص هلق»: one comparison against the counter, now. */
export async function checkAction(): Promise<ReconState> {
  await requirePermission('links.manage');
  const r = await reconcileStock(db);
  revalidatePath('/stock/reconcile');
  if (r.status === 'OFF') return { error: 'الربط مع مدير الطلبات مو شغّال' };
  if (r.status === 'FAILED') return { error: 'مدير الطلبات ما ردّ — جرّب بعد شوي' };
  return { ok: true, said: r.status === 'CLEAN' ? 'كل شي مطابق' : `لقينا ${r.diffs} فرق` };
}

/** «سكّر الفرق»: the reason is written, nothing else changes. */
export async function closeAction(id: string, _prev: ReconState, fd: FormData): Promise<ReconState> {
  await requirePermission('links.manage');
  try {
    await closeDiff(db, id, String(fd.get('note') ?? ''));
  } catch (e) {
    if (e instanceof StockError) return { error: e.message };
    throw e;
  }
  revalidatePath('/stock/reconcile');
  return { ok: true };
}
