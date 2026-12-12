/**
 * «احذف من القائمة» — the owner takes a store off the lists by hand (the registry read does the same on its own, `stores.ts`).
 */
import type { PrismaClient } from '@prisma/client';
import { OMS } from './contract';
import type { Fetcher } from './oms-client';
import { pullRegistry } from './pull';
import { StoreError } from './stores';

/**
 * «احذف من القائمة»: asks the order system again (a fresh registry read, which itself marks what is gone). Refused with the reason when the order system still has the store,
 * or when it cannot be asked. Kept in history; its warehouse links are removed; out of every list and choice.
 */
export async function removeStoreFromList(db: PrismaClient, storeId: string, userId: string | null, opts: { fetcher?: Fetcher; now?: Date } = {}): Promise<void> {
  const store = await db.storeMirror.findUnique({ where: { id: storeId } });
  if (!store || store.goneAt) throw new StoreError('NOT_FOUND', 'المتجر مو موجود');
  if (store.source !== OMS) throw new StoreError('CANNOT_CHECK', 'هالمتجر مو من مدير الطلبات');
  const read = await pullRegistry(db, { fetcher: opts.fetcher, now: opts.now });
  if (read.status !== 'OK') throw new StoreError('CANNOT_CHECK', 'ما قدرنا نسأل مدير الطلبات هسا، جرّب بعد شوي');
  const after = await db.storeMirror.findUnique({ where: { id: storeId } });
  if (!after || after.goneAt) return; // the read itself took it off the list
  throw new StoreError('STILL_THERE', 'المتجر لسا موجود بمدير الطلبات. احذفه من عنده أول، وبعدها بيطلع من هون.');
}
