/**
 * What a warehouse still holds — the reason it cannot be stopped. Two witnesses, so the answer is true before and after the stock tables exist:
 *   · the ledger: the net base value of the stock accounts tagged with the warehouse (real from S01 on);
 *   · the counter of units: a function the stock step (S08) registers; until then there are no units to count.
 */
import type { Prisma, PrismaClient } from '@prisma/client';
import { type Dec, D, ZERO } from '../money/decimal';

type Client = PrismaClient | Prisma.TransactionClient;
export type StockCounter = (client: Client, warehouseId: string) => Promise<Dec>;

const none: StockCounter = async () => ZERO;
let counter: StockCounter = none;

export function registerStockCounter(fn: StockCounter): void {
  counter = fn;
}
export function resetStockCounter(): void {
  counter = none;
}

export interface Holds {
  units: Dec;
  /** Net base value of the stock accounts in this warehouse. */
  value: Dec;
}

const STOCK_ACCOUNTS = ['STOCK_MATERIALS', 'STOCK_FINISHED', 'WIP'] as const;

export async function warehouseHolds(client: Client, warehouseId: string): Promise<Holds> {
  const [units, agg] = await Promise.all([
    counter(client, warehouseId),
    client.journalLine.aggregate({ where: { warehouseId, account: { in: [...STOCK_ACCOUNTS] } }, _sum: { amountBase: true } }),
  ]);
  return { units, value: agg._sum.amountBase ? D(agg._sum.amountBase) : ZERO };
}
