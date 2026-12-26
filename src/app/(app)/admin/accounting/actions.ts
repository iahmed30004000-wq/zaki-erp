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
  const me = await requirePermission('accounting.manage');
  const found = ACCOUNTING_SWITCHES.find((s) => s.key === key);
  if (!found) return { error: 'هالقاعدة مو موجودة' };
  const on = fd.get('on') === 'on';
  if (found.number && on) {
    // the limit is checked only when the rule is switched on (an empty box never blocks switching it off); it is rounding, so it is capped
    const raw = String(fd.get('number') ?? '').trim().replace(',', '.');
    if (!/^\d{1,3}(\.\d{1,6})?$/.test(raw) || Number(raw) > 0.001) return { error: 'اكتب الحد رقم بين صفر و0.001 (كسر تقريب مو مبلغ)' };
    await setSetting(db, found.number.key, Number(raw), me.id);
  }
  await setSetting(db, found.key, on, me.id);
  revalidatePath('/admin/accounting');
  return { ok: true };
}
