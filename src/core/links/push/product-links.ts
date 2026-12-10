/** `PUT /erp/product-links` (02 §10.2): each product of the order system tied to its item, and each of its variants to the item's colour or size, by ids. */
import type { Prisma, PrismaClient } from '@prisma/client';
import { OMS } from '../contract';
import { enqueue } from '../outbox';
import { counterOn } from './stock-ops';

type Client = PrismaClient | Prisma.TransactionClient;

export async function bodyOfProductLinks(client: Client, omsProductIds?: string[]) {
  const links = await client.productLink.findMany({ where: omsProductIds ? { omsProductId: { in: omsProductIds } } : {}, orderBy: { createdAt: 'asc' } });
  const variants = await client.variantLink.findMany({ where: { itemVariant: { itemId: { in: [...new Set(links.map((l) => l.itemId))] } } }, include: { itemVariant: { select: { itemId: true } } } });
  return {
    links: links.map((l) => ({
      product_id: l.omsProductId,
      erp_item_id: l.itemId,
      variants: variants.filter((v) => v.itemVariant.itemId === l.itemId).map((v) => ({ variant_id: v.omsVariantId, erp_variant_id: v.itemVariantId })),
    })),
  };
}

/** Called in the transaction that tied products. Only the products given are sent (all of them when none is). */
export async function pushProductLinks(client: Client, omsProductIds?: string[]): Promise<boolean> {
  if (!(await counterOn(client))) return false;
  const body = await bodyOfProductLinks(client, omsProductIds);
  if (body.links.length === 0) return false;
  await enqueue(client, { target: OMS, method: 'PUT', path: 'api/v1/erp/product-links', orderingKey: 'plinks', body });
  return true;
}
