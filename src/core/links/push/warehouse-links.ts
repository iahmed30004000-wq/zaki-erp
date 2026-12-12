/** `PUT /erp/warehouse-links` (02 §10.2): which warehouses serve a store, and in what order. The ERP is the master; the order system keeps a mirror. */
import type { Prisma, PrismaClient } from '@prisma/client';
import { OMS } from '../contract';
import { enqueue } from '../outbox';
import { counterOn } from './stock-ops';

type Client = PrismaClient | Prisma.TransactionClient;

export async function bodyOfWarehouseLinks(client: Client, storeId: string) {
  const links = await client.storeWarehouseLink.findMany({ where: { storeId }, include: { warehouse: { select: { isActive: true } } }, orderBy: { priority: 'asc' } });
  return { store_id: storeId, links: links.map((l) => ({ warehouse_id: l.warehouseId, priority: l.priority, is_active: l.warehouse.isActive })) };
}

/** Called in the transaction that changed a store's warehouses. An emptied store sends an empty list: the mirror forgets them. */
export async function pushWarehouseLinks(client: Client, storeId: string): Promise<boolean> {
  if (!(await counterOn(client))) return false;
  await enqueue(client, { target: OMS, method: 'PUT', path: 'api/v1/erp/warehouse-links', orderingKey: `wlinks:${storeId}`, body: await bodyOfWarehouseLinks(client, storeId) });
  return true;
}

/** Everything again, for the button «ابعت الربط من جديد». */
export async function pushAllWarehouseLinks(client: Client): Promise<number> {
  const gone = new Set((await client.storeMirror.findMany({ where: { goneAt: { not: null } }, select: { id: true } })).map((x) => x.id)); // the order system no longer has them
  const stores = (await client.storeWarehouseLink.findMany({ distinct: ['storeId'], select: { storeId: true } })).filter((l) => !gone.has(l.storeId));
  let n = 0;
  for (const s of stores) if (await pushWarehouseLinks(client, s.storeId)) n++;
  return n;
}
