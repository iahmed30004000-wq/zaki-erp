/** Pulling from the order system: the event log (every minute and on a poke) and the registry (stores, couriers, products). */
import type { Prisma, PrismaClient } from '@prisma/client';
import { getSetting } from '../settings/settings';
import { OMS } from './contract';
import { applyAutoLink } from '../items/auto-link';
import { registerLinkHandlers, upsertStore } from './handlers';
import { type InboxEvent, processInbox, receive, releaseHeld } from './inbox';
import { type Conn, type Fetcher, LinkError, connOf, omsGet, readEnvelope, scrub } from './oms-client';
import { markFailure, markSuccess } from './state';
import { markGoneStores } from './stores';

export type PullResult =
  | { status: 'OFF' }
  | { status: 'FAILED'; reason: string }
  | { status: 'OK'; stored: number; duplicates: number; processed: number; stopped: string };

async function active(client: PrismaClient): Promise<Conn | null> {
  const link = await client.systemLink.findUnique({ where: { code: OMS } });
  if (!link?.enabled) return null;
  return connOf(client, OMS);
}

const failText = (e: unknown, conn: Conn) => scrub(e instanceof LinkError ? e.message : e instanceof Error ? e.message : 'خطأ غير معروف', conn);

/**
 * One run: fetch pages after the cursor (re-fetching what is already stored is harmless — the inbox absorbs it), store them, process in order.
 * A failure anywhere starts or continues the link's failing clock; the next run starts from the cursor again, so a cut link loses nothing.
 */
export async function pullEvents(db: PrismaClient, opts: { fetcher?: Fetcher; now?: Date } = {}): Promise<PullResult> {
  registerLinkHandlers();
  const conn = await active(db);
  if (!conn) return { status: 'OFF' };
  const fetcher = opts.fetcher ?? fetch;
  const now = opts.now ?? new Date();
  const [limit, maxPages] = await Promise.all([getSetting(db, 'links.pageSize'), getSetting(db, 'links.maxPagesPerRun')]);
  let stored = 0;
  let duplicates = 0;
  let standIn = false;
  try {
    await releaseHeld(db, OMS);
    const cur = await db.cursor.findUnique({ where: { source: OMS } });
    let after = Number.parseInt(String(cur?.lastSeq ?? 0), 10);
    for (let page = 0; page < maxPages; page++) {
      const ans = await omsGet(conn, 'api/v1/erp/events', { after, limit: Math.min(500, limit) }, fetcher);
      standIn = standIn || ans.standIn;
      const body = ans.json as { items?: InboxEvent[]; next_after?: number; latest_seq?: number } | null;
      if (!body || !Array.isArray(body.items) || typeof body.next_after !== 'number' || typeof body.latest_seq !== 'number') {
        throw new LinkError('BAD_ANSWER', 'الجواب مش على شكل العقد');
      }
      const r = await receive(db, OMS, body.items);
      stored += r.stored;
      duplicates += r.duplicates;
      if (body.items.length === 0 || body.next_after >= body.latest_seq) break;
      after = body.next_after;
    }
  } catch (e) {
    await markFailure(db, OMS, failText(e, conn), now);
    return { status: 'FAILED', reason: failText(e, conn) };
  }
  await markSuccess(db, OMS, { standIn, now });
  const p = await processInbox(db, OMS);
  return { status: 'OK', stored, duplicates, processed: p.processed, stopped: p.stopped };
}

interface RegistryStore { id: string; name: string; country_id?: string | null; currency: string; is_test?: boolean; status: string }

/** At most this many product pages are read in one pass (1 000 each): a runaway cursor stops instead of looping. */
const REGISTRY_MAX_PAGES = 200;

/**
 * The whole registry in one snapshot. The order system pages its products by id (`next_products_after`, 500 by default, 1 000 at
 * most); every page carries every other list. Reading only the first page left every product after the 500th without an item.
 */
async function readWholeRegistry(conn: Conn, fetcher: Fetcher): Promise<{ ans: Awaited<ReturnType<typeof omsGet>>; data: Record<string, unknown> }> {
  let ans = await omsGet(conn, 'api/v1/erp/registry', { products_limit: 1000 }, fetcher);
  const data = readEnvelope(ans.json);
  const products: unknown[] = Array.isArray(data.products) ? [...data.products] : [];
  let after = typeof data.next_products_after === 'string' ? data.next_products_after : null;
  for (let page = 1; after && page < REGISTRY_MAX_PAGES; page++) {
    ans = await omsGet(conn, 'api/v1/erp/registry', { products_limit: 1000, products_after: after }, fetcher);
    const next = readEnvelope(ans.json);
    if (!Array.isArray(next.products)) throw new LinkError('BAD_ANSWER', 'صفحة منتجات ناقصة في الجواب');
    products.push(...next.products);
    const n = typeof next.next_products_after === 'string' ? next.next_products_after : null;
    if (n === after) throw new LinkError('BAD_ANSWER', 'صفحة المنتجات ما تحرّكت');
    after = n;
  }
  if (after) throw new LinkError('BAD_ANSWER', 'المنتجات أكتر من اللي منقدر نقرا بمرة');
  return { ans, data: { ...data, products, next_products_after: null } };
}

/** The registry: stores are mirrored read-only; the rest is kept whole as the snapshot later steps read. */
export async function pullRegistry(db: PrismaClient, opts: { fetcher?: Fetcher; now?: Date } = {}): Promise<PullResult | { status: 'OK'; stores: number }> {
  registerLinkHandlers();
  const conn = await active(db);
  if (!conn) return { status: 'OFF' };
  const now = opts.now ?? new Date();
  try {
    const { ans, data } = await readWholeRegistry(conn, opts.fetcher ?? fetch);
    const stores = (Array.isArray(data.stores) ? data.stores : []) as RegistryStore[];
    await db.$transaction(async (tx) => {
      for (const s of stores) {
        if (!s || typeof s.id !== 'string' || typeof s.name !== 'string') throw new LinkError('BAD_ANSWER', 'متجر ناقص في الجواب');
        await upsertStore(tx, OMS, { id: s.id, name: s.name, country_id: s.country_id ?? null, currency: s.currency, is_test: s.is_test, status: s.status }, ans.standIn, { clearGone: true });
      }
      // a store the order system no longer lists leaves the lists (kept in history); only a full list is believed
      if (Array.isArray(data.stores)) await markGoneStores(tx, OMS, stores.map((x) => x.id), now);
      const snap = data as Prisma.InputJsonValue;
      await tx.registrySnapshot.upsert({ where: { source: OMS }, create: { source: OMS, data: snap }, update: { data: snap, fetchedAt: now } });
    }, { timeout: 30_000 }); // a few hundred stores and the marks are one read
    await markSuccess(db, OMS, { standIn: ans.standIn, now });
    // every product gets its item or its place in «منتجات بلا ربط»; a failure here leaves products unlinked, which that screen shows
    await applyAutoLink(db, null).catch(() => undefined);
    return { status: 'OK', stores: stores.length };
  } catch (e) {
    await markFailure(db, OMS, failText(e, conn), now);
    return { status: 'FAILED', reason: failText(e, conn) };
  }
}

/** «جرّب الاتصال»: one cheap read, with the answer in the owner's words. Writes the link's health like any other call. */
export async function testConnection(db: PrismaClient, opts: { fetcher?: Fetcher } = {}): Promise<{ ok: boolean; message: string }> {
  const conn = await connOf(db, OMS);
  if (!conn) return { ok: false, message: 'اكتب العنوان والمفتاح أول' };
  try {
    const ans = await omsGet(conn, 'api/v1/erp/events', { after: 0, limit: 1 }, opts.fetcher ?? fetch);
    const body = ans.json as { latest_seq?: unknown } | null;
    if (!body || typeof body.latest_seq !== 'number') throw new LinkError('BAD_ANSWER', 'الجواب مش على شكل العقد');
    await markSuccess(db, OMS, { standIn: ans.standIn });
    return { ok: true, message: ans.standIn ? 'الاتصال شغّال (الطرف الثاني تجريبي)' : 'الاتصال شغّال' };
  } catch (e) {
    const reason = failText(e, conn);
    await markFailure(db, OMS, reason);
    return { ok: false, message: reason };
  }
}
