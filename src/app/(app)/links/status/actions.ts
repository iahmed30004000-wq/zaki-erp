'use server';
import { revalidatePath } from 'next/cache';
import { requirePermission } from '@/core/auth/guard';
import { db } from '@/core/db';
import { setSetting } from '@/core/settings/settings';

export interface DaysState {
  error?: string;
  ok?: boolean;
}

/** How many clean days in a row «مطابقة المخزون» needs before a country is ready (a setting, never a constant). */
export async function saveDaysAction(_prev: DaysState, fd: FormData): Promise<DaysState> {
  const me = await requirePermission('links.manage');
  // a figure typed on an Arabic keyboard (U+0660–U+0669) is read too
  const raw = String(fd.get('days') ?? '').trim().replace(/[\u0660-\u0669]/g, (c) => String(c.charCodeAt(0) - 0x0660));
  if (!/^\d{1,2}$/.test(raw) || Number(raw) < 1 || Number(raw) > 60) return { error: 'اكتب عدد أيام من 1 لـ60' };
  await setSetting(db, 'links.goLiveCleanDays', Number(raw), me.id);
  revalidatePath('/links/status');
  return { ok: true };
}
