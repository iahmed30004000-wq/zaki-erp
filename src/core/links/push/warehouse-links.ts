/** `PUT /erp/warehouse-links` (02 §10.2): which warehouses serve a store, and in what order. The ERP is the master; the order system keeps a mirror. */
import type { Prisma, PrismaClient } from '@prisma/client';
import { OMS } from '../contract';
import { enqueue } from '../outbox';
import { linkableStores } from './product-links';
import { linkOn } from './stock-ops';

type Client = PrismaClient | Prisma.TransactionClient;

/**
 * The store's warehouses as the order system accepts them: it refuses a whole call naming a warehouse of another country
 * («A store draws only from warehouses of its own country»), so a warehouse of a different country than the store's is left
 * out (and the rest keep their order, numbered from 1). A store whose country is not known yet sends them all.
 */
export async function bodyOfWarehouseLinks(client: Client, storeId: string) {
  const store = await client.storeMirror.findUnique({ where: { id: storeId }, select: { countryId: true } });
  const links = await client.storeWarehouseLink.findMany({ where: { storeId }, include: { warehouse: { select: { isActive: true, countryId: true } } }, orderBy: { priority: 'asc' } });
  const own = links.filter((l) => !store?.countryId || l.warehouse.countryId === store.countryId);
  return { store_id: storeId, links: own.map((l, i) => ({ warehouse_id: l.warehouseId, priority: i + 1, is_active: l.warehouse.isActive })) };
}

/**
 * Called in the transaction that changed a store's warehouses. An emptied store sends an empty list: the mirror forgets them.
 * A store the order system no longer lists, or a stand-in's sample, is not sent: the door answers «No such store», and the
 * store's queue would retry that forever.
 */
export async function pushWarehouseLinks(client: Client, storeId: string): Promise<boolean> {
  if (!(await linkOn(client))) return false;
  if (!(await linkableStores(client)).has(storeId)) return false;
  await enqueue(client, { target: OMS, method: 'PUT', path: 'api/v1/erp/warehouse-links', orderingKey: `wlinks:${storeId}`, body: await bodyOfWarehouseLinks(client, storeId) });
  return true;
}

/** Everything again: when the link is switched on and from «ابعت البلدان والمخازن». */
export async function pushAllWarehouseLinks(client: Client): Promise<number> {
  const stores = await client.storeWarehouseLink.findMany({ distinct: ['storeId'], select: { storeId: true } });
  let n = 0;
  for (const s of stores) if (await pushWarehouseLinks(client, s.storeId)) n++;
  return n;
}
