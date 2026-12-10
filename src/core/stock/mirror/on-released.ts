/** `stock.released`: an order that was cancelled, rejected or edited gave its reserved units back. The mirror only; no cost moves. */
import type { Prisma } from '@prisma/client';
import type { HandlerInput } from '../../links/inbox';
import { contextOf, ensureOrder, mirrorCounter } from './common';

export async function onReleased(tx: Prisma.TransactionClient, ev: HandlerInput): Promise<void> {
  const c = await contextOf(tx, ev.data, ev.key);
  await ensureOrder(tx, c);
  await mirrorCounter(tx, c, { reserved: -c.e.qty });
}
