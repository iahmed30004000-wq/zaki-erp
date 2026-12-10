/**
 * Exact conversion between units (02 §6). A unit may have ONE base: «لتر» has base «مل» with factor 1000, meaning 1 لتر = 1000 مل.
 * Two units convert only when they share a root; the arithmetic is Decimal, so 1 لتر → مل → لتر comes back exactly; a result that never ends (a third) is carried to 60 digits, never through a float.
 */
import type { Prisma, PrismaClient } from '@prisma/client';
import { type Dec, D, Decimal } from '../money/decimal';

export interface UnitRef {
  id: string;
  baseUnitId: string | null;
  factor: string | Dec | Prisma.Decimal | null;
}

export class UnitError extends Error {}

const rootOf = (u: UnitRef) => u.baseUnitId ?? u.id;
const perRoot = (u: UnitRef): Dec => (u.baseUnitId && u.factor !== null ? D(u.factor) : new Decimal(1));

/** `qty` of `from`, in `to`. Refuses two units with no common base rather than guessing. */
export function convert(qty: string | Dec, from: UnitRef, to: UnitRef): Dec {
  if (rootOf(from) !== rootOf(to)) throw new UnitError('الوحدتين ما إلهم أساس مشترك، ما بنقدر نحوّل');
  return D(qty).times(perRoot(from)).dividedBy(perRoot(to));
}

export async function convertBetween(client: PrismaClient | Prisma.TransactionClient, fromId: string, toId: string, qty: string | Dec): Promise<Dec> {
  const rows = await client.unit.findMany({ where: { id: { in: [fromId, toId] } } });
  const from = rows.find((r) => r.id === fromId);
  const to = rows.find((r) => r.id === toId);
  if (!from || !to) throw new UnitError('وحدة غير موجودة');
  return convert(qty, from, to);
}
