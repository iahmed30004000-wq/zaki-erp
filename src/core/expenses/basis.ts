/**
 * What BY_ORDERS and BY_SALES weigh: the month's delivered orders and delivered net sales per store (and per item of a store).
 * They come from `OrderRef` and `StatementShare`, which the stock link (S13) and the money link (S14) fill. Until then there is nothing to read, the
 * basis is empty, and the cascade says so in «كيف انقسم؟» and splits equally. The reader is the one seam: S13/S14 replace `loadBasis`.
 */
import type { Prisma, PrismaClient } from '@prisma/client';
import { type Basis, noBasis } from './allocate';

type Client = PrismaClient | Prisma.TransactionClient;

export async function loadBasis(client: Client, month: string): Promise<Basis> {
  void client;
  void month;
  return noBasis();
}
