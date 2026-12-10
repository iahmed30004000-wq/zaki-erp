/**
 * What BY_ORDERS and BY_SALES weigh: the month's delivered orders and delivered net sales per store (and per item of a store). They come from `StatementShare`
 * (the money link, S14): the shares a statement or a hand-taken collection booked, by the day it was booked. With none the basis is empty, the cascade says
 * so in «كيف انقسم؟» and splits equally.
 */
import type { Prisma, PrismaClient } from '@prisma/client';
import { type Basis, noBasis } from './allocate';
import { D, fixed } from '../money/decimal';

type Client = PrismaClient | Prisma.TransactionClient;

export async function loadBasis(client: Client, month: string): Promise<Basis> {
  const from = new Date(`${month}-01T00:00:00Z`);
  const next = new Date(Date.UTC(from.getUTCFullYear(), from.getUTCMonth() + 1, 1));
  const rows = await client.statementShare.findMany({ where: { day: { gte: from, lt: next }, pieces: { gt: 0 } }, select: { storeId: true, itemId: true, omsOrderId: true, netBase: true } });
  const b = noBasis();
  const storeOrders = new Map<string, Set<string>>();
  const itemOrders = new Map<string, Set<string>>();
  const add = (m: Record<string, string>, k: string, v: string) => { m[k] = fixed(D(m[k] ?? '0').plus(D(v)), 6); };
  for (const r of rows) {
    add(b.storeSales, r.storeId, r.netBase.toString());
    add(b.itemSales, `${r.storeId}:${r.itemId}`, r.netBase.toString());
    (storeOrders.get(r.storeId) ?? storeOrders.set(r.storeId, new Set()).get(r.storeId)!).add(r.omsOrderId);
    const ik = `${r.storeId}:${r.itemId}`;
    (itemOrders.get(ik) ?? itemOrders.set(ik, new Set()).get(ik)!).add(r.omsOrderId);
  }
  for (const [k, s] of storeOrders) b.storeOrders[k] = String(s.size);
  for (const [k, s] of itemOrders) b.itemOrders[k] = String(s.size);
  return b;
}
