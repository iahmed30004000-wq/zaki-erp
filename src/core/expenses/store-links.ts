/**
 * Which warehouses serve a store, and in what order (02 §5.6). A store may be linked to several warehouses; the expense cascade lists a warehouse's
 * stores by this priority (1 first), and the fulfilment routing of S13 pushes the same order to the order system. A change rebuilds the CURRENT
 * month's shares only: a month that is over keeps what it showed.
 */
import type { Prisma, PrismaClient } from '@prisma/client';
import { audit } from '../audit/log';
import { pushWarehouseLinks } from '../links/push/warehouse-links';
import { inTx } from '../tx';
import { ExpenseError } from './errors';
import { rebuildCurrentMonth } from './expenses';

type Client = PrismaClient | Prisma.TransactionClient;

export interface StoreLinkRow {
  storeId: string;
  storeName: string;
  countryId: string | null;
  links: { warehouseId: string; warehouseName: string; priority: number }[];
}

export async function listStoreLinks(client: Client): Promise<StoreLinkRow[]> {
  const [stores, links, warehouses] = await Promise.all([
    client.storeMirror.findMany({ where: { isTest: false, goneAt: null }, select: { id: true, name: true, countryId: true } }),
    client.storeWarehouseLink.findMany({ orderBy: [{ priority: 'asc' }] }),
    client.warehouse.findMany({ select: { id: true, name: true } }),
  ]);
  const wName = new Map(warehouses.map((w) => [w.id, w.name]));
  return stores
    .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
    .map((s) => ({
      storeId: s.id, storeName: s.name, countryId: s.countryId,
      links: links.filter((l) => l.storeId === s.id).map((l) => ({ warehouseId: l.warehouseId, warehouseName: wName.get(l.warehouseId) ?? '—', priority: l.priority })),
    }));
}

/** Sets the warehouses of one store, in the order given (the first gets priority 1). Empty = the store serves from none. */
export function setStoreWarehouses(client: Client, storeId: string, warehouseIds: string[], userId: string | null) {
  return inTx(client, async (tx) => {
    const store = await tx.storeMirror.findFirst({ where: { id: storeId, isTest: false, goneAt: null } });
    if (!store) throw new ExpenseError('NOT_FOUND', 'المتجر مو موجود');
    const ids = [...new Set(warehouseIds)];
    if (ids.length !== warehouseIds.length) throw new ExpenseError('BAD_INPUT', 'المخزن انكتب مرتين');
    const found = await tx.warehouse.findMany({ where: { id: { in: ids }, isActive: true }, select: { id: true } });
    if (found.length !== ids.length) throw new ExpenseError('BAD_INPUT', 'في مخزن مو موجود أو موقوف');
    const before = await tx.storeWarehouseLink.findMany({ where: { storeId }, orderBy: { priority: 'asc' } });
    const same = before.length === ids.length && before.every((l, i) => l.warehouseId === ids[i] && l.priority === i + 1);
    if (same) return { changed: false };
    await tx.storeWarehouseLink.deleteMany({ where: { storeId } });
    if (ids.length) await tx.storeWarehouseLink.createMany({ data: ids.map((warehouseId, i) => ({ storeId, warehouseId, priority: i + 1 })) });
    await audit(tx, { userId, action: 'store.warehouses', entity: 'StoreMirror', entityId: storeId, before: { warehouses: before.map((l) => l.warehouseId) }, after: { warehouses: ids } });
    await pushWarehouseLinks(tx, storeId);
    await rebuildCurrentMonth(tx);
    return { changed: true };
  });
}
