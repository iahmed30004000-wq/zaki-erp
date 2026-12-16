'use server';

import { revalidatePath } from 'next/cache';
import { requirePermission } from '@/core/auth/guard';
import { db } from '@/core/db';
import { StockError } from '@/core/stock/errors';
import { closeDiff, reconcileStock } from '@/core/stock/reconcile';
import { setSetting } from '@/core/settings/settings';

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

/** «تنبيه الفروقات»: the switch and the size from which the home screen speaks (units, 0 = every difference). */
export async function saveAlertAction(_prev: ReconState, fd: FormData): Promise<ReconState> {
  const me = await requirePermission('links.manage');
  const raw = String(fd.get('minQty') ?? '').trim().replace(',', '.');
  const min = Number(raw);
  if (!/^\d{1,9}(\.\d{1,3})?$/.test(raw) || !Number.isFinite(min)) return { error: 'اكتب الحد رقم، صفر أو أكتر (لحد 3 منازل)' };
  await setSetting(db, 'reconcile.alertOn', fd.get('on') === 'on', me.id);
  await setSetting(db, 'reconcile.alertMinQty', min, me.id);
  revalidatePath('/stock/reconcile');
  revalidatePath('/');
  return { ok: true, said: 'انحفظ' };
}
