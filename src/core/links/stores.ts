/**
 * A store the order system no longer lists. The ERP's copy of the stores never drops one (history needs its name), so a store gone from the registry is MARKED gone —
 * the row stays, every list and choice leaves it out, its warehouse links go (a reversing step, audited). A store that appears again is cleared by the next read (`upsertStore`).
 *
 * Two ways in: the registry read marks them on its own (`markGoneStores`), and the owner may take one off by hand (`removeStoreFromList`, in `store-remove.ts`) — which first asks the order system again and is refused,
 * with the reason, while the order system still has the store.
 */
import type { Prisma } from '@prisma/client';
import { audit } from '../audit/log';

type Tx = Prisma.TransactionClient;

export class StoreError extends Error {
  constructor(public code: 'NOT_FOUND' | 'STILL_THERE' | 'CANNOT_CHECK', message: string) {
    super(message);
    this.name = 'StoreError';
  }
}

/** Takes one store off the lists: marks it, drops its warehouse links, writes the audit row. Returns false when it was already gone. */
async function retire(tx: Tx, storeId: string, userId: string | null, why: string, now: Date): Promise<boolean> {
  const hit = await tx.storeMirror.updateMany({ where: { id: storeId, goneAt: null }, data: { goneAt: now } });
  if (hit.count === 0) return false;
  const links = await tx.storeWarehouseLink.findMany({ where: { storeId }, orderBy: { priority: 'asc' }, select: { warehouseId: true } });
  if (links.length) await tx.storeWarehouseLink.deleteMany({ where: { storeId } });
  await audit(tx, { userId, action: 'store.gone', entity: 'StoreMirror', entityId: storeId, before: { warehouses: links.map((l) => l.warehouseId) }, after: { gone: true, why } });
  return true;
}

/**
 * After a full registry read: every live store of `source` that is not in the answer is marked gone. An answer that lists no store at all while we hold live ones
 * is not believed (a broken answer must not empty the lists) — nothing is marked, and the next good read does it.
 */
export async function markGoneStores(tx: Tx, source: string, seenIds: string[], now: Date): Promise<string[]> {
  const live = await tx.storeMirror.findMany({ where: { source, goneAt: null }, select: { id: true } });
  if (seenIds.length === 0) return [];
  const seen = new Set(seenIds);
  const gone: string[] = [];
  for (const s of live) if (!seen.has(s.id) && (await retire(tx, s.id, null, 'registry', now))) gone.push(s.id);
  return gone;
}
