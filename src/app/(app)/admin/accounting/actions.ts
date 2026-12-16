'use server';

import { revalidatePath } from 'next/cache';
import { requirePermission } from '@/core/auth/guard';
import { db } from '@/core/db';
import { ACCOUNTING_SWITCHES } from '@/core/settings/accounting-switches';
import { setSetting } from '@/core/settings/settings';

export interface SwitchState {
  error?: string;
  ok?: boolean;
}

/** One accounting switch, on or off. Only the keys the list names; every change is audited by `setSetting`. */
export async function saveSwitchAction(key: string, _prev: SwitchState, fd: FormData): Promise<SwitchState> {
  const me = await requirePermission('rates.manage');
  const found = ACCOUNTING_SWITCHES.find((s) => s.key === key);
  if (!found) return { error: 'هالقاعدة مو موجودة' };
  await setSetting(db, found.key, fd.get('on') === 'on', me.id);
  revalidatePath('/admin/accounting');
  return { ok: true };
}
