import type { PrismaClient } from '@prisma/client';
import { OMS } from '@/core/links/contract';
import { deliverOutbox } from '@/core/links/outbox';
import { retryCounterWaits } from '@/core/links/push/calls';
import { pullEvents, pullRegistry } from '@/core/links/pull';

let running = false;

/**
 * One round of everything the links do in the background. Safe to call from anywhere, any number of times: the inbox takes its own
 * lock per row and every delivery carries its Idempotency-Key, so two rounds at once (even in two server processes) cannot apply or send anything twice.
 */
export async function runLinkPass(db: PrismaClient, opts: { withRegistry?: boolean } = {}): Promise<void> {
  if (running) return;
  running = true;
  try {
    if (opts.withRegistry) await pullRegistry(db);
    await pullEvents(db);
    await retryCounterWaits(db);
    await deliverOutbox(db, OMS);
  } finally {
    running = false;
  }
}
