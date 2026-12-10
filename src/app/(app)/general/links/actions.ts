'use server';

import { revalidatePath } from 'next/cache';
import { requirePermission } from '@/core/auth/guard';
import { db } from '@/core/db';
import { ExpenseError } from '@/core/expenses/errors';
import { setStoreWarehouses } from '@/core/expenses/store-links';

export interface LinksState {
  error?: string;
  ok?: boolean;
}

export async function setStoreWarehousesAction(storeId: string, _prev: LinksState, fd: FormData): Promise<LinksState> {
  const me = await requirePermission('admin.warehouses');
  try {
    await setStoreWarehouses(db, storeId, fd.getAll('warehouseIds').map(String), me.id);
    revalidatePath('/general/links');
    revalidatePath('/money/expenses');
    return { ok: true };
  } catch (e) {
    if (e instanceof ExpenseError) return { error: e.message };
    throw e;
  }
}
