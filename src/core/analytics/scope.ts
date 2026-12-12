/**
 * THE LEVEL CHIP of every analytics tab: الكل · بلد · متجر · مخزن (04-ui «التحليلات»). A level only chooses WHICH rows are read — the formulas never change with it
 * (S17 test: «level filter changes the set, never the formula»). A level is turned into the stores and the warehouses it covers:
 *   بلد  → its stores and its warehouses · متجر → itself and the warehouses linked to it · مخزن → itself and the stores linked to it.
 */
import type { Prisma, PrismaClient } from '@prisma/client';

type Client = PrismaClient | Prisma.TransactionClient;

export type LevelKind = 'ALL' | 'COUNTRY' | 'STORE' | 'WAREHOUSE';
export interface Level {
  kind: LevelKind;
  id: string | null;
}
export const LEVEL_LABELS: Record<LevelKind, string> = { ALL: 'الكل', COUNTRY: 'بلد', STORE: 'متجر', WAREHOUSE: 'مخزن' };

export interface Scope {
  level: Level;
  /** `null` = no limit. */
  stores: string[] | null;
  warehouses: string[] | null;
  /** The chosen node's name, «الكل» for no limit. */
  label: string;
}

export function parseLevel(kind: string | undefined, id: string | undefined): Level {
  if ((kind === 'COUNTRY' || kind === 'STORE' || kind === 'WAREHOUSE') && id) return { kind, id };
  return { kind: 'ALL', id: null };
}

export async function resolveScope(client: Client, level: Level): Promise<Scope> {
  if (level.kind === 'ALL' || !level.id) return { level: { kind: 'ALL', id: null }, stores: null, warehouses: null, label: LEVEL_LABELS.ALL };
  if (level.kind === 'COUNTRY') {
    const [c, stores, wh] = await Promise.all([
      client.country.findUnique({ where: { id: level.id }, select: { name: true } }),
      client.storeMirror.findMany({ where: { countryId: level.id, goneAt: null }, select: { id: true } }),
      client.warehouse.findMany({ where: { countryId: level.id }, select: { id: true } }),
    ]);
    return { level, stores: stores.map((s) => s.id), warehouses: wh.map((w) => w.id), label: c?.name ?? '—' };
  }
  if (level.kind === 'STORE') {
    const [s, links] = await Promise.all([
      client.storeMirror.findUnique({ where: { id: level.id }, select: { name: true } }),
      client.storeWarehouseLink.findMany({ where: { storeId: level.id }, select: { warehouseId: true } }),
    ]);
    return { level, stores: [level.id], warehouses: links.map((l) => l.warehouseId), label: s?.name ?? '—' };
  }
  const [w, links] = await Promise.all([
    client.warehouse.findUnique({ where: { id: level.id }, select: { name: true } }),
    client.storeWarehouseLink.findMany({ where: { warehouseId: level.id }, select: { storeId: true } }),
  ]);
  return { level, stores: links.map((l) => l.storeId), warehouses: [level.id], label: w?.name ?? '—' };
}

/** The nodes a chip can pick, for the second row of chips. */
export async function levelChoices(client: Client): Promise<Record<Exclude<LevelKind, 'ALL'>, { id: string; name: string }[]>> {
  const [c, s, w] = await Promise.all([
    client.country.findMany({ orderBy: { name: 'asc' }, select: { id: true, name: true } }),
    client.storeMirror.findMany({ where: { goneAt: null }, orderBy: { name: 'asc' }, select: { id: true, name: true } }),
    client.warehouse.findMany({ where: { isActive: true }, orderBy: { name: 'asc' }, select: { id: true, name: true } }),
  ]);
  return { COUNTRY: c, STORE: s, WAREHOUSE: w };
}
