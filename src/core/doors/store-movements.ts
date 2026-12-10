/**
 * `GET /api/v1/store-movements` (02 §10.3): a store's own movements on the wallets linked to it, for the order system's «حركات المتجر». Only lines tagged with THIS
 * store on a wallet linked to it, so another store's rows never appear; no balances. Newest first, paged by the entry's sequence.
 */
import type { PrismaClient } from '@prisma/client';
import { D, ZERO, fixed } from '../money/decimal';
import { dateToDay, isDay } from '../rates/rates';
import { docLabel } from '../wallets/labels';

export interface StoreMovement { number: string; wallet_id: string; direction: 'IN' | 'OUT'; amount: string; currency: string; type: string; occurred_on: string }
export interface StoreMovementsPage { items: StoreMovement[]; next_cursor: string | null }

export async function storeMovements(client: PrismaClient, q: { storeId: string; from?: string | null; to?: string | null; cursor?: string | null; limit?: number }): Promise<StoreMovementsPage> {
  const limit = Math.min(Math.max(q.limit ?? 100, 1), 500);
  const linked = (await client.walletStoreLink.findMany({ where: { storeId: q.storeId }, select: { walletId: true } })).map((l) => l.walletId);
  if (linked.length === 0) return { items: [], next_cursor: null };
  const before = q.cursor && /^\d+$/.test(q.cursor) ? BigInt(q.cursor) : null;
  const entries = await client.journalEntry.findMany({
    where: {
      lines: { some: { account: 'WALLET', storeId: q.storeId, walletId: { in: linked } } },
      ...(q.from && isDay(q.from) ? { occurredOn: { gte: new Date(`${q.from}T00:00:00Z`), ...(q.to && isDay(q.to) ? { lte: new Date(`${q.to}T00:00:00Z`) } : {}) } } : q.to && isDay(q.to) ? { occurredOn: { lte: new Date(`${q.to}T00:00:00Z`) } } : {}),
      ...(before ? { seq: { lt: before } } : {}),
    },
    orderBy: { seq: 'desc' },
    take: limit + 1,
    include: { lines: { where: { account: 'WALLET', storeId: q.storeId, walletId: { in: linked } } } },
  });
  const page = entries.slice(0, limit);
  const items: StoreMovement[] = [];
  for (const e of page) {
    const byWallet = new Map<string, { net: ReturnType<typeof D>; currency: string }>();
    for (const l of e.lines) {
      const k = l.walletId!;
      const cur = byWallet.get(k) ?? { net: ZERO, currency: l.currencyCode };
      byWallet.set(k, { net: cur.net.plus(D(l.amount)), currency: l.currencyCode });
    }
    for (const [walletId, v] of byWallet) {
      if (v.net.isZero()) continue;
      const direction = v.net.isNegative() ? 'OUT' : 'IN';
      items.push({ number: e.number ?? `E-${e.seq}`, wallet_id: walletId, direction, amount: fixed(v.net.abs(), 3), currency: v.currency, type: docLabel(e.docType, direction), occurred_on: dateToDay(e.occurredOn) });
    }
  }
  return { items, next_cursor: entries.length > limit ? String(page[page.length - 1]!.seq) : null };
}
