/**
 * A store the order system no longer lists. The ERP's copy of the stores never drops one (history needs its name), so a store gone from the registry is MARKED gone —
 * the row stays and every list and choice leaves it out. Its warehouse links are KEPT by the automatic mark (a wrong answer must be fully undone by the next good one: a store that
 * appears again is cleared by the registry read, `upsertStore` with `clearGone`); only the owner's «احذف من القائمة» drops them (`store-remove.ts`).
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

/**
 * After a full registry read: every live store of `source` that is not in the answer is marked gone, with one audit row each. An answer that lists no store at all
 * is not believed (a broken answer must not empty the lists) — nothing is marked, and the next good read does it.
 */
export async function markGoneStores(tx: Tx, source: string, seenIds: string[], now: Date): Promise<string[]> {
  if (seenIds.length === 0) return [];
  const live = await tx.storeMirror.findMany({ where: { source, goneAt: null }, select: { id: true } });
  const seen = new Set(seenIds);
  const gone: string[] = [];
  for (const s of live) {
    if (seen.has(s.id)) continue;
    const hit = await tx.storeMirror.updateMany({ where: { id: s.id, goneAt: null }, data: { goneAt: now } });
    if (hit.count === 0) continue;
    await audit(tx, { userId: null, action: 'store.gone', entity: 'StoreMirror', entityId: s.id, after: { gone: true, why: 'registry' } });
    gone.push(s.id);
  }
  return gone;
}
