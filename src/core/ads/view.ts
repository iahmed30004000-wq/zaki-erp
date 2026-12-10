/** What the ads screen shows: the days waiting for a decision (grouped by day, each with what stops it), the approved ones, and the top-ups. Aggregates and names only. */
import type { Prisma, PrismaClient } from '@prisma/client';
import { D, ZERO, fixed, sum } from '../money/decimal';
import { dateToDay } from '../rates/rates';
import { readiness } from './approve';
import { registryCampaigns } from './map';

type Client = PrismaClient | Prisma.TransactionClient;

export interface AdRow {
  id: string;
  day: string;
  campaign: string;
  campaignRef: string;
  store: string;
  item: string | null;
  amount: string;
  currency: string;
  adAccountRef: string | null;
  wallet: string | null;
  /** Why it cannot be approved yet: a sentence, or null. */
  issue: string | null;
  /** What the owner must give first. */
  needs: 'PRODUCT' | 'ACCOUNT' | null;
  note: string | null;
  rejectReason: string | null;
  source: string;
}
export interface AdDay { day: string; rows: AdRow[]; totals: { currency: string; amount: string }[] }
export interface TopUpRow { id: string; number: string; day: string; from: string; to: string; amount: string; currency: string; commission: string }

const totalsOf = (rows: AdRow[]) => {
  const by = new Map<string, ReturnType<typeof D>>();
  for (const r of rows) by.set(r.currency, (by.get(r.currency) ?? ZERO).plus(D(r.amount)));
  return [...by].map(([currency, a]) => ({ currency, amount: fixed(a, 3) }));
};

export async function adRows(client: Client, status: 'PENDING' | 'APPROVED' | 'REJECTED', take = 300): Promise<AdRow[]> {
  const rows = await client.adSpendDay.findMany({ where: { status }, orderBy: [{ day: 'desc' }, { campaignRef: 'asc' }], take });
  const campaigns = await registryCampaigns(client);
  const [items, stores, wallets] = await Promise.all([
    client.item.findMany({ where: { id: { in: rows.map((r) => r.itemId).filter((x): x is string => !!x) } }, select: { id: true, name: true } }),
    client.storeMirror.findMany({ select: { id: true, name: true } }),
    client.wallet.findMany({ select: { id: true, name: true } }),
  ]);
  const im = new Map(items.map((i) => [i.id, i.name]));
  const sm = new Map(stores.map((s) => [s.id, s.name]));
  const wm = new Map(wallets.map((w) => [w.id, w.name]));
  const out: AdRow[] = [];
  for (const r of rows) {
    let issue: string | null = null;
    let needs: AdRow['needs'] = null;
    let walletId = r.walletId;
    if (status === 'PENDING') {
      const ready = await readiness(client, r);
      if ('reason' in ready) {
        issue = ready.reason;
        needs = ready.reason === 'بدّها ربط بمنتج' ? 'PRODUCT' : ready.reason === 'بدّها ربط بحساب إعلانات' ? 'ACCOUNT' : null;
      } else walletId = ready.walletId;
    }
    out.push({
      id: r.id, day: dateToDay(r.day), campaignRef: r.campaignRef, campaign: r.campaignRef.startsWith('manual:') ? 'يدوي' : campaigns.get(r.campaignRef)?.code ?? r.campaignRef, store: r.storeId ? sm.get(r.storeId) ?? r.storeId : '—',
      item: r.itemId ? im.get(r.itemId) ?? null : null, amount: fixed(D(r.amount), 3), currency: r.currencyCode, adAccountRef: r.adAccountRef, wallet: walletId ? wm.get(walletId) ?? null : null,
      issue, needs, note: r.note, rejectReason: r.rejectReason, source: r.source,
    });
  }
  return out;
}

export function groupByDay(rows: AdRow[]): AdDay[] {
  const by = new Map<string, AdRow[]>();
  for (const r of rows) by.set(r.day, [...(by.get(r.day) ?? []), r]);
  return [...by].map(([day, rs]) => ({ day, rows: rs, totals: totalsOf(rs) }));
}

export async function topUpRows(client: Client, take = 100): Promise<TopUpRow[]> {
  const rows = await client.adTopUp.findMany({ orderBy: [{ occurredOn: 'desc' }, { createdAt: 'desc' }], take });
  const wallets = await client.wallet.findMany({ select: { id: true, name: true } });
  const wm = new Map(wallets.map((w) => [w.id, w.name]));
  return rows.map((r) => ({ id: r.id, number: r.number, day: dateToDay(r.occurredOn), from: wm.get(r.fromWalletId) ?? '—', to: wm.get(r.adWalletId) ?? '—', amount: fixed(D(r.amount), 3), currency: r.currencyCode, commission: fixed(D(r.commission), 3) }));
}

export async function pendingCount(client: Client): Promise<number> {
  return client.adSpendDay.count({ where: { status: 'PENDING' } });
}

export const sumAmounts = (rows: { amount: string }[]) => fixed(sum(rows.map((r) => D(r.amount))), 3);
