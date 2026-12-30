/**
 * Reading the day's ad spend (02 §5.8). The order system already pulls Meta every day and answers it at `GET /api/v1/ad-spend`; the ERP reads that door with its own
 * key and never calls the platform. Each day × campaign becomes ONE `AdSpendDay` row, PENDING — it counts nowhere until the owner approves it. The same day read twice
 * is the same row (a pending one follows the new figure; an approved one is never touched).
 */
import type { Prisma, PrismaClient } from '@prisma/client';
import { OMS } from '../links/contract';
import { type Conn, type Fetcher, LinkError, connOf, omsGet, scrub } from '../links/oms-client';
import { type Dec, D, ZERO, fixed } from '../money/decimal';
import { dayToDate, dateToDay, todayOf } from '../rates/rates';
import { getSetting } from '../settings/settings';
import { itemOfCampaign, registryCampaigns } from './map';


export interface SpendInput {
  day: string;
  campaignRef: string;
  adAccountRef: string | null;
  storeId: string | null;
  omsProductId: string | null;
  currencyCode: string;
  amount: Dec;
  source: 'OMS' | 'OMS_MANUAL';
  note?: string | null;
}

/** One row per source × campaign × day. Pending follows the figure; anything decided stays as it was decided. Returns what happened. */
export async function upsertSpend(tx: Prisma.TransactionClient, s: SpendInput): Promise<'CREATED' | 'UPDATED' | 'SAME' | 'LOCKED'> {
  const itemId = await itemOfCampaign(tx, s.campaignRef, s.omsProductId);
  const where = { source_campaignRef_day: { source: s.source, campaignRef: s.campaignRef, day: dayToDate(s.day) } };
  const had = await tx.adSpendDay.findUnique({ where });
  const data = { adAccountRef: s.adAccountRef, storeId: s.storeId, omsProductId: s.omsProductId, itemId, currencyCode: s.currencyCode, amount: fixed(s.amount, 3) };
  if (!had) {
    await tx.adSpendDay.create({ data: { ...data, day: dayToDate(s.day), campaignRef: s.campaignRef, source: s.source, note: s.note ?? null } });
    return 'CREATED';
  }
  if (had.status !== 'PENDING') return 'LOCKED';
  if (D(had.amount).equals(s.amount) && had.itemId === itemId && had.storeId === s.storeId && had.adAccountRef === s.adAccountRef) return 'SAME';
  await tx.adSpendDay.update({ where: { id: had.id }, data });
  return 'UPDATED';
}

export type PullAdsResult = { status: 'OFF' } | { status: 'FAILED'; reason: string } | { status: 'OK'; created: number; updated: number; days: number };

export async function pullAdSpend(db: PrismaClient, opts: { fetcher?: Fetcher; now?: Date; days?: number } = {}): Promise<PullAdsResult> {
  const link = await db.systemLink.findUnique({ where: { code: OMS } });
  if (!link?.enabled) return { status: 'OFF' };
  const conn: Conn | null = await connOf(db, OMS);
  if (!conn) return { status: 'OFF' };
  const now = opts.now ?? new Date();
  const today = await todayOf(db, now);
  // the order system's door takes at most 31 days between date_from and date_to (32 days counted inclusively)
  const span = Math.min(32, Math.max(1, opts.days ?? (await getSetting(db, 'ads.pullDays'))));
  const from = dateToDay(new Date(dayToDate(today).getTime() - (span - 1) * 86_400_000));
  const limit = await getSetting(db, 'ads.pageSize');
  const sums = new Map<string, { day: string; ref: string; currency: string; amount: Dec }>();
  try {
    let cursor: string | undefined;
    for (let page = 0; page < 50; page++) {
      const ans = await omsGet(conn, 'api/v1/ad-spend', { level: 'campaign', date_from: from, date_to: today, limit, cursor }, opts.fetcher ?? fetch);
      const body = ans.json as { items?: { date: string; ad_id?: string; campaign_id?: string | null; spend: string; currency: string }[]; next_cursor?: string | null } | null;
      if (!body || !Array.isArray(body.items)) throw new LinkError('BAD_ANSWER', 'الجواب مش على شكل العقد');
      for (const r of body.items) {
        const ref = r.campaign_id ?? (r.ad_id ? `ad:${r.ad_id}` : null);
        if (!ref || !/^\d{4}-\d{2}-\d{2}$/.test(r.date)) continue;
        const k = `${r.date}|${ref}|${r.currency}`;
        const cur = sums.get(k) ?? { day: r.date, ref, currency: r.currency.trim().toUpperCase(), amount: ZERO };
        sums.set(k, { ...cur, amount: cur.amount.plus(D(r.spend)) });
      }
      if (!body.next_cursor) break;
      cursor = body.next_cursor;
    }
  } catch (e) {
    return { status: 'FAILED', reason: scrub(e instanceof Error ? e.message : 'خطأ غير معروف', conn) };
  }
  const campaigns = await registryCampaigns(db);
  let created = 0;
  let updated = 0;
  await db.$transaction(async (tx) => {
    for (const s of sums.values()) {
      const c = campaigns.get(s.ref);
      const r = await upsertSpend(tx, { day: s.day, campaignRef: s.ref, adAccountRef: c?.ad_account_id ?? null, storeId: c?.store_id ?? null, omsProductId: c?.product_id ?? null, currencyCode: s.currency, amount: s.amount, source: 'OMS' });
      if (r === 'CREATED') created++;
      if (r === 'UPDATED') updated++;
    }
  });
  return { status: 'OK', created, updated, days: new Set([...sums.values()].map((s) => s.day)).size };
}
