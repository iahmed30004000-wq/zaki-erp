import type { Prisma, PrismaClient } from '@prisma/client';
import type { Tree } from './allocate';

type Client = PrismaClient | Prisma.TransactionClient;

const byName = (a: { name: string }, b: { name: string }) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0);

/**
 * The tree the cascade walks, as it is now: the active countries and warehouses, the stores of the order system (test stores out), the stores each
 * warehouse serves in priority order, and the items each store lists. Names sort by code point, so a tie is always broken the same way.
 */
export async function loadTree(client: Client): Promise<Tree> {
  const [countries, warehouses, links, stores, plinks, items] = await Promise.all([
    client.country.findMany({ where: { isActive: true }, select: { id: true, name: true } }),
    client.warehouse.findMany({ where: { isActive: true }, select: { id: true, name: true, countryId: true } }),
    client.storeWarehouseLink.findMany({ orderBy: [{ priority: 'asc' }] }),
    client.storeMirror.findMany({ where: { isTest: false, goneAt: null }, select: { id: true, name: true, countryId: true } }),
    client.productLink.findMany({ select: { itemId: true, omsStoreId: true } }),
    client.item.findMany({ where: { kind: 'PRODUCT', isActive: true }, select: { id: true, name: true } }),
  ]);
  const storeById = new Map(stores.map((s) => [s.id, s]));
  const itemById = new Map(items.map((i) => [i.id, i]));
  const tree: Tree = { countries: countries.sort(byName), warehouses: warehouses.sort(byName), storesOfWarehouse: {}, storesOfCountry: {}, itemsOfStore: {} };
  for (const l of links) {
    const s = storeById.get(l.storeId);
    if (s) (tree.storesOfWarehouse[l.warehouseId] ??= []).push({ id: s.id, name: s.name });
  }
  for (const key of Object.keys(tree.storesOfWarehouse)) {
    // priority first (already in that order), then the name among equals
    const order = new Map(links.filter((l) => l.warehouseId === key).map((l) => [l.storeId, l.priority]));
    tree.storesOfWarehouse[key]!.sort((a, b) => (order.get(a.id)! - order.get(b.id)!) || byName(a, b));
  }
  for (const s of stores.slice().sort(byName)) if (s.countryId) (tree.storesOfCountry[s.countryId] ??= []).push({ id: s.id, name: s.name });
  const seen = new Set<string>();
  for (const l of plinks) {
    const item = itemById.get(l.itemId);
    const key = `${l.omsStoreId}:${l.itemId}`;
    if (!item || !storeById.has(l.omsStoreId) || seen.has(key)) continue;
    seen.add(key);
    (tree.itemsOfStore[l.omsStoreId] ??= []).push({ id: item.id, name: item.name });
  }
  for (const k of Object.keys(tree.itemsOfStore)) tree.itemsOfStore[k]!.sort(byName);
  return tree;
}
