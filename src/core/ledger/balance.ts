/** Balances are sums of ledger lines — there is no second number to drift (02 §5.1). Money leaves here as strings. */
import type { Prisma, PrismaClient } from '@prisma/client';
import { type Dec, D, ZERO, fixed } from '../money/decimal';
import { dayToDate } from '../rates/rates';
import type { AccountCode } from './accounts';
import { type UnratedNote, unratedOf } from './unrated';

type Client = PrismaClient | Prisma.TransactionClient;

export interface LineFilter {
  account?: AccountCode;
  walletId?: string;
  warehouseId?: string;
  itemId?: string;
  batchId?: string;
  storeId?: string;
  countryId?: string;
  currencyCode?: string;
  /** Entries dated on or before this day. */
  upTo?: string;
}

function where(f: LineFilter): Prisma.JournalLineWhereInput {
  const { upTo, ...rest } = f;
  return { ...rest, ...(upTo ? { entry: { occurredOn: { lte: dayToDate(upTo) } } } : {}) };
}

export interface Sum {
  /** In the lines' own currency — meaningful only when the filter fixes one currency. */
  amount: Dec;
  /** In the base currency. */
  amountBase: Dec;
  lines: number;
  /** Fix 1d: lines in the filter with no rate, which `amountBase` could not count. */
  needsRate: UnratedNote | null;
}

export async function sumLines(client: Client, filter: LineFilter): Promise<Sum> {
  const w = where(filter);
  const [r, needsRate] = await Promise.all([client.journalLine.aggregate({ where: w, _sum: { amount: true, amountBase: true }, _count: true }), unratedOf(client, w)]);
  return { amount: r._sum.amount ? D(r._sum.amount) : ZERO, amountBase: r._sum.amountBase ? D(r._sum.amountBase) : ZERO, needsRate, lines: r._count };
}

/** A wallet's balance: the sum of its WALLET lines in each currency it ever held (normally one). */
export async function walletBalance(client: Client, walletId: string, upTo?: string): Promise<Record<string, string>> {
  const rows = await client.journalLine.groupBy({ by: ['currencyCode'], where: where({ account: 'WALLET', walletId, upTo }), _sum: { amount: true } });
  return Object.fromEntries(rows.map((r) => [r.currencyCode, fixed(r._sum.amount ? D(r._sum.amount) : ZERO, 3)]));
}

/** The books close when every base amount in the ledger adds up to zero. Anything else is a red alert (02 §6, job `ledger-integrity`). */
export async function ledgerIsBalanced(client: Client): Promise<{ ok: boolean; sumBase: string }> {
  const r = await client.journalLine.aggregate({ _sum: { amountBase: true } }); // rated lines only: each entry balances in them (trigger); the unrated count is the integrity check's own figure
  const sumBase = r._sum.amountBase ? D(r._sum.amountBase) : ZERO;
  return { ok: sumBase.isZero(), sumBase: fixed(sumBase, 6) };
}
