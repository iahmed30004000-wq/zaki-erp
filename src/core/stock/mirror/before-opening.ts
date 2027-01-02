/**
 * What left the shelf before the opening count (05 §4–5, §7.2: «nothing from the shadow period is booked»).
 *
 * The link may run while a warehouse has not been counted yet. Its parcels become lots with no batch, and the opening count says what is on the shelf WITHOUT them.
 * So an opening (a count sheet in «جرد افتتاحي» mode, or «رصيد افتتاحي» on a receipt) marks those lots `beforeOpening`: no batch ever fills them, and the day they are
 * delivered nothing is taken. Goods of such a lot that come back after the count were not counted, so they arrive as a batch of their own, «بدون سعر».
 *
 * No journal entry is written for any of it: these goods were never in the books.
 */
import type { Prisma, ShipLot } from '@prisma/client';

type Tx = Prisma.TransactionClient;

/** The moment the item's shelf was counted in this warehouse (the sheet's submit, or its first opening receipt); null when it never was. */
export async function openedAt(tx: Tx, warehouseId: string, itemId: string): Promise<Date | null> {
  const line = await tx.countLine.findFirst({
    where: { itemId, sheet: { warehouseId, mode: 'OPENING', status: 'APPROVED' } },
    orderBy: { sheet: { submittedAt: 'desc' } },
    select: { sheet: { select: { submittedAt: true } } },
  });
  const receipt = await tx.journalLine.findFirst({
    where: { account: 'EQUITY_OPENING', itemId, warehouseId },
    orderBy: { entry: { postedAt: 'asc' } },
    select: { entry: { select: { postedAt: true } } },
  });
  const all = [line?.sheet.submittedAt, receipt?.entry.postedAt].filter((d): d is Date => !!d);
  return all.length ? new Date(Math.max(...all.map((d) => d.getTime()))) : null;
}

/** An opening of the item: every lot still without a batch that left up to `until` is settled. A parcel that left after the count stays and takes its units from it. */
export async function settleEarlierLots(tx: Tx, p: { warehouseId: string; itemId: string; until: Date }): Promise<number> {
  const r = await tx.shipLot.updateMany({
    where: { warehouseId: p.warehouseId, itemId: p.itemId, batchId: null, beforeOpening: false, state: { in: ['SHIPPED', 'DELIVERED'] }, createdAt: { lte: p.until } },
    data: { beforeOpening: true },
  });
  return r.count;
}

/** The opening sheet of this warehouse that was counted and waits for its second hand. */
const waitingSheet = (tx: Tx, warehouseId: string) => tx.countSheet.findFirst({ where: { warehouseId, mode: 'OPENING', status: 'SUBMITTED' }, select: { submittedAt: true } });

/** Has the ERP this item, or a finished count, in this warehouse? Until then whatever reaches its shelf will be counted with the rest. */
export async function itemStarted(tx: Tx, warehouseId: string, itemId: string): Promise<boolean> {
  if (await tx.batch.findFirst({ where: { warehouseId, itemId }, select: { id: true } })) return true;
  return !!(await tx.countSheet.findFirst({ where: { warehouseId, mode: 'OPENING', status: { in: ['SUBMITTED', 'APPROVED'] } }, select: { id: true } }));
}

/** Did the units of this lot leave before the count of the warehouse they left (approved, or counted and waiting)? */
export async function leftBeforeCount(tx: Tx, lot: Pick<ShipLot, 'batchId' | 'beforeOpening' | 'warehouseId' | 'createdAt'>): Promise<boolean> {
  if (lot.batchId) return false;
  if (lot.beforeOpening) return true;
  const s = await waitingSheet(tx, lot.warehouseId);
  return !!s?.submittedAt && lot.createdAt <= s.submittedAt;
}

/** Was the event already with us when the item was counted here? Then what it says about the shelf is in the count. */
export async function inTheCount(tx: Tx, warehouseId: string, itemId: string, receivedAt: Date | undefined): Promise<boolean> {
  if (!receivedAt) return false;
  const at = await openedAt(tx, warehouseId, itemId);
  return !!at && receivedAt <= at;
}
