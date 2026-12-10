import type { Prisma, PrismaClient } from '@prisma/client';
import { type Dec, D, ZERO } from '../money/decimal';

type Client = PrismaClient | Prisma.TransactionClient;

/** How many of an item (one colour or size when it has them) are in a warehouse now. */
export async function onHandOf(client: Client, warehouseId: string, itemId: string, variantId?: string | null): Promise<Dec> {
  const batches = await client.batch.findMany({ where: { warehouseId, itemId, qtyOnHand: { gt: 0 } }, include: { variants: true } });
  let total = ZERO;
  for (const b of batches) total = total.plus(variantId ? D(b.variants.find((v) => v.itemVariantId === variantId)?.qtyOnHand ?? '0') : D(b.qtyOnHand));
  return total;
}
