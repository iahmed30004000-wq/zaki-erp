/** `stock.reserved`: the counter held units for a confirmed order. The ERP mirrors the number («محجوز»); no cost moves. */
import type { Prisma } from '@prisma/client';
import { type Ctx, contextOf, ensureOrder, mirrorCounter } from './common';
import type { HandlerInput } from '../../links/inbox';

export async function onReserved(tx: Prisma.TransactionClient, ev: HandlerInput): Promise<Ctx> {
  const c = await contextOf(tx, ev.data, ev.key);
  await ensureOrder(tx, c);
  await mirrorCounter(tx, c, { reserved: c.e.qty });
  return c;
}
