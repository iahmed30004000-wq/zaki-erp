/**
 * The units a transfer lost on the road (02 §4.6 → §4.7). When the receiver counts fewer than were sent, the missing units' value stays on the road
 * (`TRANSIT`) and a PENDING damage order is opened for them; the second person decides what it was (a loss, or the courier pays).
 */
import type { Prisma, PrismaClient } from '@prisma/client';
import { type Dec, D, ZERO, fixed, sum } from '../money/decimal';
import { getSetting } from '../settings/settings';
import { nextNumber, shareOf } from './common';

type Client = PrismaClient | Prisma.TransactionClient;

/** What the missing units of one transfer line were worth when they left: each lot's value less the share of it that arrived. */
export async function shortfallValue(client: Client, lineId: string): Promise<Dec> {
  const lots = await client.transferLot.findMany({ where: { lineId } });
  return sum(lots.map((l) => D(l.valueBase).minus(shareOf(l.valueBase, l.qty, l.qtyReceived ?? '0'))));
}

export async function openShortfalls(tx: Prisma.TransactionClient, transfer: { id: string; toWarehouseId: string; number: string }, userId: string): Promise<number> {
  const lines = await tx.transferLine.findMany({ where: { transferId: transfer.id } });
  const short = lines.filter((l) => l.qtyReceived !== null && D(l.qtyReceived).lessThan(D(l.qtySent)));
  if (short.length === 0) return 0;
  const name = await getSetting(tx, 'damage.transitReason');
  const reason = (await tx.damageReason.findFirst({ where: { name, isActive: true } })) ?? (await tx.damageReason.findFirst({ where: { isActive: true }, orderBy: { sortOrder: 'asc' } }));
  if (!reason) return 0;
  const prefix = await getSetting(tx, 'damage.numberPrefix');
  for (const l of short) {
    const missing = D(l.qtySent).minus(D(l.qtyReceived ?? ZERO));
    await tx.damageOrder.create({
      data: {
        number: await nextNumber(tx, 'damage_number_seq', prefix), targetKind: 'TRANSFER_SHORTFALL', warehouseId: transfer.toWarehouseId, itemId: l.itemId, itemVariantId: l.itemVariantId, transferLineId: l.id,
        qty: fixed(missing, 3), reasonId: reason.id, note: `نقل ${transfer.number}`, requestedById: userId,
      },
    });
  }
  return short.length;
}
