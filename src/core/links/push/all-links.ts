/**
 * Every link again, in one go: which item each product is (`PUT /erp/product-links`) and which warehouses serve each store
 * (`PUT /erp/warehouse-links`). Sent when the link is switched on and by «ابعت البلدان والمخازن», queued after the mirror of
 * countries and warehouses. They ride other queues than the mirror, so the order is best effort: one delivery round sends the
 * oldest first, and if the mirror is refused, a link naming a warehouse the order system does not know yet is refused too and
 * goes through on a later retry, once the mirror has. Both are upserts by id: sending them twice changes nothing.
 */
import type { Prisma, PrismaClient } from '@prisma/client';
import { pushProductLinks } from './product-links';
import { pushAllWarehouseLinks } from './warehouse-links';

type Client = PrismaClient | Prisma.TransactionClient;

export async function enqueueAllLinks(client: Client): Promise<{ products: boolean; stores: number }> {
  const products = await pushProductLinks(client);
  const stores = await pushAllWarehouseLinks(client);
  return { products, stores };
}
