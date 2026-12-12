'use server';

import { revalidatePath } from 'next/cache';
import { requirePermission } from '@/core/auth/guard';
import { db } from '@/core/db';
import { StoreError } from '@/core/links/stores';
import { removeStoreFromList } from '@/core/links/store-remove';

export interface RemoveState {
  error?: string;
  ok?: boolean;
}

/** «احذف من القائمة»: asks the order system again; refused with the reason while it still has the store. Kept in history. */
export async function removeStoreAction(storeId: string, _prev: RemoveState): Promise<RemoveState> {
  const me = await requirePermission('links.manage');
  try {
    await removeStoreFromList(db, storeId, me.id);
    for (const path of ['/general/stores', '/general/links', '/money/wallets', '/money/ads', '/money/partners', '/money/expenses']) revalidatePath(path);
    return { ok: true };
  } catch (e) {
    if (e instanceof StoreError) return { error: e.message };
    throw e;
  }
}
