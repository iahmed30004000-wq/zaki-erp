/**
 * While a damage order is PENDING its lots are held (02 §4.7): the units are still in their batch, but nothing else may take them. A hold is exactly
 * the order's `DamageLot` rows of a PENDING order; approving or rejecting the order releases it by changing the status, nothing is written or erased.
 */
import type { Prisma, PrismaClient } from '@prisma/client';
import { type Dec, D, ZERO } from '../money/decimal';

type Client = PrismaClient | Prisma.TransactionClient;

export interface Held {
  /** Per batch and colour or size (`batchId|variantId`, an item without colours has an empty second part). */
  byLot: Map<string, Dec>;
  /** Per batch, all colours together. */
  byBatch: Map<string, Dec>;
}

export const lotKey = (batchId: string, variantId?: string | null) => `${batchId}|${variantId ?? ''}`;

export async function heldIn(client: Client, batchIds: string[], except?: string): Promise<Held> {
  const held: Held = { byLot: new Map(), byBatch: new Map() };
  if (batchIds.length === 0) return held;
  const rows = await client.damageLot.findMany({ where: { batchId: { in: batchIds }, order: { status: 'PENDING', ...(except ? { id: { not: except } } : {}) } } });
  for (const r of rows) {
    const k = lotKey(r.batchId, r.itemVariantId);
    held.byLot.set(k, (held.byLot.get(k) ?? ZERO).plus(D(r.qty)));
    held.byBatch.set(r.batchId, (held.byBatch.get(r.batchId) ?? ZERO).plus(D(r.qty)));
  }
  return held;
}

/** What is free to take from a batch for one colour or size (or the whole batch's count): its quantity less what a pending damage holds. */
export function freeQty(b: { id: string; qtyOnHand: Prisma.Decimal | string; variants?: { itemVariantId: string; qtyOnHand: Prisma.Decimal | string }[] }, variantId: string | null | undefined, held: Held): Dec {
  const have = variantId ? D(b.variants?.find((v) => v.itemVariantId === variantId)?.qtyOnHand ?? '0') : D(b.qtyOnHand);
  const h = variantId ? held.byLot.get(lotKey(b.id, variantId)) : held.byBatch.get(b.id);
  const free = have.minus(h ?? ZERO);
  return free.greaterThan(ZERO) ? free : ZERO;
}
