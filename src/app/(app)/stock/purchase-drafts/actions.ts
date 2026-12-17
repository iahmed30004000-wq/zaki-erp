'use server';

import { revalidatePath } from 'next/cache';
import { audit } from '@/core/audit/log';
import { requirePermission } from '@/core/auth/guard';
import { db } from '@/core/db';

/** «ألغِ المسودة»: a reminder nobody needs any more. Nothing else changes (a draft books no batch). */
export async function cancelDraftAction(id: string): Promise<void> {
  const me = await requirePermission('batches.receive');
  const done = await db.purchaseDraft.updateMany({ where: { id, status: 'DRAFT' }, data: { status: 'CANCELLED', cancelledAt: new Date() } });
  if (done.count > 0) await audit(db, { userId: me.id, action: 'purchase_draft.cancel', entity: 'PurchaseDraft', entityId: id });
  revalidatePath('/stock/purchase-drafts');
}
