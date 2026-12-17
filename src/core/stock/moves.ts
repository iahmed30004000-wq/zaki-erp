/**
 * The stock ledger (`StockMove`): one row for every change of what is in a warehouse, written once. `writeMove` is the only writer; a mistake is a
 * reversing row with its own key. The list is read-only.
 */
import type { Prisma, PrismaClient } from '@prisma/client';
import { type Dec, D, fixed } from '../money/decimal';
import { getSetting } from '../settings/settings';

type Client = PrismaClient | Prisma.TransactionClient;

export const MOVE_LABELS: Record<string, string> = {
  RECEIPT: 'استلام',
  COST_ADDED: 'كلفة مضافة',
  PRICED: 'تسعير',
  PRICE_CORRECTED: 'تصحيح سعر',
  ISSUE: 'صرف',
  PULL: 'سحب للتجميع',
  RETURN_TO_BATCH: 'رجوع للدفعة',
  OUTPUT: 'ناتج تجميع',
  TRANSFER_OUT: 'نقل طالع',
  TRANSFER_IN: 'نقل داخل',
  TRANSFER_BACK: 'رجوع من نقل ملغي',
  DAMAGE: 'إتلاف',
  REWORK_OUT: 'لإعادة التجميع',
  COUNT: 'جرد',
  OPENING: 'جرد افتتاحي',
  SHIP: 'شحن',
  RETURN: 'مرتجع',
  UNSHIP: 'تراجع شحن',
};
export const moveLabel = (type: string) => MOVE_LABELS[type] ?? 'حركة';

export interface NewMove {
  at: Date;
  warehouseId: string;
  itemId: string;
  itemVariantId?: string | null;
  batchId?: string | null;
  type: string;
  bucket?: string;
  qty: string | Dec;
  valueBase: string | Dec;
  docType: string;
  docId: string;
  orderRef?: string | null;
  /** Idempotency: the same key written twice writes one row. */
  key: string;
  userId?: string | null;
}

export async function writeMove(tx: Prisma.TransactionClient, m: NewMove) {
  const existing = await tx.stockMove.findUnique({ where: { key: m.key } });
  if (existing) return existing;
  return tx.stockMove.create({
    data: {
      at: m.at, warehouseId: m.warehouseId, itemId: m.itemId, itemVariantId: m.itemVariantId ?? null, batchId: m.batchId ?? null, type: m.type, bucket: m.bucket ?? 'ON_HAND',
      qty: fixed(D(m.qty), 3), valueBase: fixed(D(m.valueBase), 6), docType: m.docType, docId: m.docId, orderRef: m.orderRef ?? null, key: m.key, createdById: m.userId ?? null,
    },
  });
}

export interface MoveRow {
  id: string;
  seq: string;
  at: string;
  day: string;
  type: string;
  label: string;
  warehouseName: string;
  itemName: string;
  variantLabel: string | null;
  batchNumber: string | null;
  qty: string;
  /** Null for a person without the cost key. */
  valueBase: string | null;
  docType: string;
  docId: string;
}

export interface MoveFilter {
  type?: string;
  warehouseId?: string;
  itemId?: string;
  from?: string;
  to?: string;
  withCost: boolean;
  take?: number;
  /** Rows older than this move (by seq): the next page. */
  before?: string;
}

/** The most rows one CSV export of the moves carries (a bigger history is cut here and the file says so in its header). */
export const MOVE_EXPORT_MAX = 5000;

/** The stock ledger, newest first. The value is cut on the server for a person without the cost key. */
export async function listMoves(client: Client, f: MoveFilter): Promise<{ rows: MoveRow[]; more: boolean }> {
  const take = f.take ?? (await getSetting(client, 'stock.pageSize'));
  const where: Prisma.StockMoveWhereInput = {
    ...(f.type ? { type: f.type } : {}),
    ...(f.warehouseId ? { warehouseId: f.warehouseId } : {}),
    ...(f.itemId ? { itemId: f.itemId } : {}),
    ...(f.from || f.to ? { at: { ...(f.from ? { gte: new Date(`${f.from}T00:00:00Z`) } : {}), ...(f.to ? { lt: new Date(new Date(`${f.to}T00:00:00Z`).getTime() + 86_400_000) } : {}) } } : {}),
    ...(f.before ? { seq: { lt: BigInt(f.before) } } : {}),
  };
  const found = await client.stockMove.findMany({ where, orderBy: { seq: 'desc' }, take: take + 1 });
  const page = found.slice(0, take);
  const [wh, items, variants, batches] = await Promise.all([
    client.warehouse.findMany({ where: { id: { in: [...new Set(page.map((m) => m.warehouseId))] } }, select: { id: true, name: true } }),
    client.item.findMany({ where: { id: { in: [...new Set(page.map((m) => m.itemId))] } }, select: { id: true, name: true } }),
    client.itemVariant.findMany({ where: { id: { in: page.flatMap((m) => (m.itemVariantId ? [m.itemVariantId] : [])) } }, select: { id: true, label: true } }),
    client.batch.findMany({ where: { id: { in: page.flatMap((m) => (m.batchId ? [m.batchId] : [])) } }, select: { id: true, number: true } }),
  ]);
  const wn = new Map(wh.map((x) => [x.id, x.name])), inn = new Map(items.map((x) => [x.id, x.name])), vn = new Map(variants.map((x) => [x.id, x.label])), bn = new Map(batches.map((x) => [x.id, x.number]));
  return {
    rows: page.map((m) => ({
      id: m.id, seq: String(m.seq), at: m.at.toISOString(), day: m.at.toISOString().slice(0, 10), type: m.type, label: moveLabel(m.type), warehouseName: wn.get(m.warehouseId) ?? '—',
      itemName: inn.get(m.itemId) ?? '—', variantLabel: m.itemVariantId ? vn.get(m.itemVariantId) ?? null : null, batchNumber: m.batchId ? bn.get(m.batchId) ?? null : null,
      qty: fixed(D(m.qty), 3), valueBase: f.withCost ? fixed(D(m.valueBase), 6) : null, docType: m.docType, docId: m.docId,
    })),
    more: found.length > take,
  };
}
