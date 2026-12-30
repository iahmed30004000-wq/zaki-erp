/** `PUT /erp/product-links` (02 §10.2): each product of the order system tied to its item, and each of its variants to the item's colour or size, by ids. */
import type { Prisma, PrismaClient } from '@prisma/client';
import { OMS } from '../contract';
import { enqueue } from '../outbox';
import { linkOn } from './stock-ops';

type Client = PrismaClient | Prisma.TransactionClient;

/** The order system's door takes at most this many links, and this many variants, in one call (its `lib/erp/links.ts`). */
export const PRODUCT_LINKS_PER_CALL = 500;
export const PRODUCT_LINK_VARIANTS_PER_CALL = 3000;

export interface ProductLinkOut { product_id: string; erp_item_id: string; variants: { variant_id: string; erp_variant_id: string }[] }

interface SnapProduct { id?: unknown; store_id?: unknown; variants?: { id?: unknown }[] }

/** The stores a link may name: still listed by the order system, and not a stand-in's sample (unless the link IS the stand-in). */
export async function linkableStores(client: Client): Promise<Set<string>> {
  const link = await client.systemLink.findUnique({ where: { code: OMS }, select: { standIn: true } });
  const rows = await client.storeMirror.findMany({ where: { source: OMS, goneAt: null, ...(link?.standIn ? {} : { isSample: false }) }, select: { id: true } });
  return new Set(rows.map((s) => s.id));
}

/**
 * The links the order system will accept, in calls it will accept. Its door refuses the WHOLE call for one bad link, and every
 * product link rides one queue that retries a refusal forever, so each rule it checks is kept here:
 * - only products it still lists (the registry snapshot), of a store it still has (and no stand-in sample from testing);
 * - a product's variants are ITS OWN variants (from the snapshot) that are tied to a colour or size of its item: twins in two
 *   stores share one item, and sending the item's every variant gave a product its twin's ids (refused: not its variant);
 * - at most 500 links and 3 000 variants a call.
 */
export async function bodiesOfProductLinks(client: Client, omsProductIds?: string[]): Promise<{ links: ProductLinkOut[] }[]> {
  const links = await client.productLink.findMany({ where: omsProductIds ? { omsProductId: { in: omsProductIds } } : {}, orderBy: [{ createdAt: 'asc' }, { omsProductId: 'asc' }] });
  if (links.length === 0) return [];
  const snap = await client.registrySnapshot.findUnique({ where: { source: OMS }, select: { data: true } });
  const listed = new Map<string, SnapProduct>();
  for (const p of ((snap?.data as { products?: SnapProduct[] } | null)?.products ?? [])) if (typeof p?.id === 'string') listed.set(p.id, p);
  const stores = await linkableStores(client);
  const tied = await client.variantLink.findMany({ include: { itemVariant: { select: { itemId: true } } } });
  const byOmsVariant = new Map(tied.map((v) => [v.omsVariantId, v]));

  const out: ProductLinkOut[] = [];
  for (const l of links) {
    const p = listed.get(l.omsProductId);
    if (!p || typeof p.store_id !== 'string' || !stores.has(p.store_id)) continue;
    const seen = new Set<string>();
    const variants: ProductLinkOut['variants'] = [];
    for (const v of p.variants ?? []) {
      if (typeof v?.id !== 'string' || seen.has(v.id)) continue;
      const t = byOmsVariant.get(v.id);
      if (!t || t.itemVariant.itemId !== l.itemId) continue;
      seen.add(v.id);
      variants.push({ variant_id: v.id, erp_variant_id: t.itemVariantId });
    }
    out.push({ product_id: l.omsProductId, erp_item_id: l.itemId, variants });
  }

  const bodies: { links: ProductLinkOut[] }[] = [];
  let cur: ProductLinkOut[] = [];
  let curVariants = 0;
  for (const link of out) {
    const n = link.variants.length;
    if (cur.length > 0 && (cur.length >= PRODUCT_LINKS_PER_CALL || curVariants + n > PRODUCT_LINK_VARIANTS_PER_CALL)) {
      bodies.push({ links: cur });
      cur = [];
      curVariants = 0;
    }
    cur.push(link);
    curVariants += n;
  }
  if (cur.length > 0) bodies.push({ links: cur });
  return bodies;
}

/** Called in the transaction that tied products. Only the products given are sent (all of them when none is). */
export async function pushProductLinks(client: Client, omsProductIds?: string[]): Promise<boolean> {
  if (!(await linkOn(client))) return false;
  const bodies = await bodiesOfProductLinks(client, omsProductIds);
  for (const body of bodies) await enqueue(client, { target: OMS, method: 'PUT', path: 'api/v1/erp/product-links', orderingKey: 'plinks', body });
  return bodies.length > 0;
}
