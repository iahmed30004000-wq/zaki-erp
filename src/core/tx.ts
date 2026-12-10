import type { Prisma, PrismaClient } from '@prisma/client';

/** Runs `fn` in one transaction (a change and what must be written with it commit together); inside one already, as it is. */
export function inTx<T>(client: PrismaClient | Prisma.TransactionClient, fn: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
  return '$transaction' in client ? (client as PrismaClient).$transaction((tx) => fn(tx)) : fn(client as Prisma.TransactionClient);
}
