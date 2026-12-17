/**
 * The keeper's scope (OPEN-MAP 2): `UserScope` rows say which countries and warehouses a person works in. NO row = no limit (every existing person is unchanged).
 * Any row narrows the person to the warehouses it names — a country row means all that country's warehouses. Only the doors that move stock between warehouses ask
 * (sending, cancelling and receiving a transfer); what a person may SEE stays with their role's permissions.
 */
import type { Prisma, PrismaClient } from '@prisma/client';
import { StockError } from '../stock/errors';

type Client = PrismaClient | Prisma.TransactionClient;

/** The warehouses a person is limited to, or null when nothing limits them. */
export async function warehouseScopeOf(client: Client, userId: string): Promise<Set<string> | null> {
  const rows = await client.userScope.findMany({ where: { userId }, select: { countryId: true, warehouseId: true } });
  if (rows.length === 0) return null;
  const ids = new Set(rows.flatMap((r) => (r.warehouseId ? [r.warehouseId] : [])));
  const countries = rows.flatMap((r) => (r.countryId ? [r.countryId] : []));
  if (countries.length > 0) for (const w of await client.warehouse.findMany({ where: { countryId: { in: countries } }, select: { id: true } })) ids.add(w.id);
  return ids;
}

/** Refuses a person whose scope leaves this warehouse out, with the sentence they read. */
export async function assertWarehouseScope(client: Client, userId: string, warehouseId: string, what: 'send' | 'receive'): Promise<void> {
  const scope = await warehouseScopeOf(client, userId);
  if (scope === null || scope.has(warehouseId)) return;
  const name = (await client.warehouse.findUnique({ where: { id: warehouseId }, select: { name: true } }))?.name ?? 'هالمخزن';
  throw new StockError('NOT_ALLOWED', what === 'send' ? `«${name}» مو من مخازنك — ما بتقدر تبعت أو تلغي نقل منو` : `«${name}» مو من مخازنك — ما بتقدر تستلم نقل إلو`);
}

/** The scope as the screen edits it: the person's countries and warehouses (empty both = no limit). */
export async function scopeRowsOf(client: Client, userId: string): Promise<{ countryIds: string[]; warehouseIds: string[] }> {
  const rows = await client.userScope.findMany({ where: { userId }, select: { countryId: true, warehouseId: true } });
  return { countryIds: rows.flatMap((r) => (r.countryId ? [r.countryId] : [])), warehouseIds: rows.flatMap((r) => (r.warehouseId ? [r.warehouseId] : [])) };
}

/** Replaces the person's scope with exactly these countries and warehouses (empty = no limit). Audited by the caller. */
export async function setScope(client: Client, userId: string, input: { countryIds: string[]; warehouseIds: string[] }): Promise<void> {
  const countries = [...new Set(input.countryIds)];
  const warehouses = [...new Set(input.warehouseIds)];
  const [okC, okW] = await Promise.all([
    client.country.count({ where: { id: { in: countries } } }),
    client.warehouse.count({ where: { id: { in: warehouses } } }),
  ]);
  if (okC !== countries.length || okW !== warehouses.length) throw new StockError('BAD_INPUT', 'بلد أو مخزن مو موجود');
  await client.userScope.deleteMany({ where: { userId } });
  await client.userScope.createMany({ data: [...countries.map((countryId) => ({ userId, countryId })), ...warehouses.map((warehouseId) => ({ userId, warehouseId }))] });
}
