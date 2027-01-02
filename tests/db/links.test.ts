import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createFakeOms } from '../../tools/fake-oms/oms';
import { OMS } from '@/core/links/contract';
import { registerLinkHandlers } from '@/core/links/handlers';
import { acceptGap, forgetHandler, inboxStatus, processInbox, receive, registerHandler, releaseHeld, skipStuck } from '@/core/links/inbox';
import { importRegistry } from '@/core/links/mirror';
import { connOf, omsSend } from '@/core/links/oms-client';
import { backoffSeconds, deliverOutbox, enqueue } from '@/core/links/outbox';
import { pullEvents, pullRegistry, testConnection } from '@/core/links/pull';
import { sign } from '@/core/links/signature';
import { linkCards, saveLink } from '@/core/links/state';
import { setManualRate, todayOf } from '@/core/rates/rates';
import { createRow } from '@/core/registry/service';
import { hasDb, makeDb } from '../helpers/tempdb';

const hold = vi.hoisted(() => ({ client: null as unknown }));
vi.mock('@/core/db', () => ({ db: new Proxy({}, { get: (_t, p) => (hold.client as Record<string | symbol, unknown>)[p] }) }));
vi.mock('next/server', () => ({ after: (fn: () => unknown) => void fn() }));
vi.stubEnv('ENCRYPTION_KEY', 'ab'.repeat(32));

const KEY = 'test-fake-oms-key-ABCD1234';
const SIGNING = 'test-fake-oms-signing-WXYZ9876';
const URL_ = 'http://127.0.0.1:4010';
// The clock the test lives on starts at the real moment: rows written by the database stamp the real time, and a fixed date goes stale the day it passes.
const T0 = new Date(Math.floor(Date.now() / 60_000) * 60_000);
const minutes = (n: number) => new Date(T0.getTime() + n * 60_000);

const ev = (seq: number, type: string, data: unknown = {}) => ({ seq, type, key: `k:${type}:${seq}`, at: T0.toISOString(), data });
const store = (id: string, name = 'متجر تجريبي') => ({ id, name, country_id: 'ctry-a', currency: 'XAA', is_test: false, status: 'ACTIVE' });

describe.runIf(hasDb)('the link to the order system (real Postgres, stand-in order system)', () => {
  let h: NonNullable<Awaited<ReturnType<typeof makeDb>>>;
  const c = () => h.client;
  beforeAll(async () => {
    h = (await makeDb())!;
    hold.client = h.client;
    registerLinkHandlers();
    // the stand-in's scripted day names one item and one warehouse; the stock events of S13 need them to exist
    const country = await h.client.country.create({ data: { code: 'XQ', name: 'بلد الربط', currencyCode: 'USD', minorUnit: 2, timezone: 'UTC' } });
    await h.client.warehouse.create({ data: { id: 'wh-a1', countryId: country.id, name: 'مخزن تجريبي أ' } });
    await h.client.item.create({ data: { id: 'item-1', sku: 'S-1', name: 'منتج تجريبي', kind: 'PRODUCT', sourcing: 'READY', unitId: (await h.client.unit.findFirstOrThrow()).id, hasVariants: true } });
    await h.client.itemVariant.create({ data: { id: 'var-1a', itemId: 'item-1', label: 'أ', optionKey: 'a' } });
    // and its money days (S14): a wallet, an expense type and a rate for the stand-in's currency
    const walletCountry = await h.client.country.create({ data: { code: 'XW', name: 'بلد المحفظة', currencyCode: 'USD', minorUnit: 2, timezone: 'UTC' } });
    await h.client.wallet.create({ data: { id: 'wal-1', name: 'محفظة المحاكي', currencyCode: 'XAA', kind: 'BANK', countryId: walletCountry.id } });
    await h.client.expenseType.create({ data: { id: 'type-1', name: 'مصروف المحاكي', group: 'عام', defaultLevel: 'STORE', defaultSplit: 'EQUAL' } });
    await setManualRate(h.client, { code: 'XAA', day: await todayOf(h.client), rate: '1', userId: 'test' });
    // the stand-in dates its events by the UTC day, the business day follows the timezone setting: for a few hours each evening they differ, so the rate is there for both
    const utcDay = new Date().toISOString().slice(0, 10);
    if (utcDay !== (await todayOf(h.client))) await setManualRate(h.client, { code: 'XAA', day: utcDay, rate: '1', userId: 'test' });
  }, 60_000);
  afterAll(async () => h?.drop());

  /* ── the inbox ── */

  it('a page replayed twice is stored once and applied once', async () => {
    const page = [ev(1, 'store.changed', store('s-1')), ev(2, 'store.changed', store('s-2'))];
    expect(await receive(c(), 'A', page)).toEqual({ stored: 2, duplicates: 0 });
    expect(await receive(c(), 'A', page)).toEqual({ stored: 0, duplicates: 2 });
    expect((await processInbox(c(), 'A')).processed).toBe(2);
    expect(await receive(c(), 'A', page)).toEqual({ stored: 0, duplicates: 2 });
    expect((await processInbox(c(), 'A')).processed).toBe(0);
    expect(await c().inbox.count({ where: { source: 'A' } })).toBe(2);
    expect(await c().storeMirror.count({ where: { source: 'A' } })).toBe(2);
    expect((await c().cursor.findUniqueOrThrow({ where: { source: 'A' } })).lastSeq).toBe(BigInt(2));
  });

  it('a gap in seq stops processing until it is filled, and nothing after it is applied early', async () => {
    await receive(c(), 'B', [ev(1, 'store.changed', store('b-1')), ev(2, 'store.changed', store('b-2')), ev(4, 'store.changed', store('b-4'))]);
    const r = await processInbox(c(), 'B');
    expect(r).toEqual({ processed: 2, stopped: 'GAP' });
    expect((await inboxStatus(c(), 'B')).gapAt).toBe(BigInt(3));
    expect(await c().storeMirror.findUnique({ where: { id: 'b-4' } })).toBeNull();
    // the missing one arrives: both go through, in order
    await receive(c(), 'B', [ev(3, 'store.changed', store('b-3'))]);
    expect((await processInbox(c(), 'B')).processed).toBe(2);
    expect(await c().storeMirror.findUnique({ where: { id: 'b-4' } })).not.toBeNull();
    expect((await inboxStatus(c(), 'B')).gapAt).toBeNull();
  });

  it('the owner can accept a hole that will never be filled; it is audited and processing goes on', async () => {
    await receive(c(), 'B2', [ev(1, 'store.changed', store('c-1')), ev(3, 'store.changed', store('c-3'))]);
    expect((await processInbox(c(), 'B2')).stopped).toBe('GAP');
    expect(await acceptGap(c(), 'B2', null)).toBe(BigInt(2));
    expect(await acceptGap(c(), 'B2', null)).toBeNull(); // no hole left to accept
    expect((await processInbox(c(), 'B2')).processed).toBe(2);
    expect(await c().storeMirror.findUnique({ where: { id: 'c-3' } })).not.toBeNull();
    expect(await c().auditLog.count({ where: { action: 'inbox.accept_gap' } })).toBe(1);
  });

  it('an event that cannot be applied stops the line and is shown; the owner can skip it', async () => {
    await receive(c(), 'C', [ev(1, 'store.changed', { id: 'bad' }), ev(2, 'store.changed', store('d-2'))]);
    expect(await processInbox(c(), 'C')).toEqual({ processed: 0, stopped: 'STUCK' });
    const st = await inboxStatus(c(), 'C');
    expect(st.stuck?.type).toBe('store.changed');
    expect(st.stuck?.attempts).toBe(1);
    expect(await c().storeMirror.findUnique({ where: { id: 'd-2' } })).toBeNull();
    expect(await skipStuck(c(), 'C', null)).toBe(BigInt(1));
    expect((await processInbox(c(), 'C')).processed).toBe(2);
    expect(await c().storeMirror.findUnique({ where: { id: 'd-2' } })).not.toBeNull();
    expect(await c().auditLog.count({ where: { action: 'inbox.skip_stuck' } })).toBe(1);
  });

  it('an unknown type is stored and skipped; a type whose step is not built yet is held, then replayed in order when its handler arrives', async () => {
    forgetHandler('order.facts'); // «known, step not built yet» is the state under test
    await receive(c(), 'D', [ev(1, 'never.heard.of', { x: 1 }), ev(2, 'order.facts', { n: 1 }), ev(3, 'store.changed', store('e-3')), ev(4, 'order.facts', { n: 2 })]);
    const r = await processInbox(c(), 'D');
    expect(r.stopped).toBe('NOTHING');
    const rows = await c().inbox.findMany({ where: { source: 'D' }, orderBy: { seq: 'asc' } });
    expect(rows.map((x) => x.status)).toEqual(['SKIPPED', 'HELD', 'DONE', 'HELD']);
    const seen: number[] = [];
    registerHandler('order.facts', async (_tx, e) => void seen.push((e.data as { n: number }).n));
    expect(await releaseHeld(c(), 'D')).toBe(2);
    expect((await processInbox(c(), 'D')).processed).toBe(2);
    expect(seen).toEqual([1, 2]);
    expect((await processInbox(c(), 'D')).processed).toBe(0); // and never twice
    expect(seen).toEqual([1, 2]);
  });

  it('the inbox content is final: a row cannot be deleted or rewritten', async () => {
    await expect(c().inbox.deleteMany({ where: { source: 'A' } })).rejects.toThrow();
    await expect(c().inbox.updateMany({ where: { source: 'A' }, data: { type: 'other' } })).rejects.toThrow();
  });

  /* ── the signed hook ── */

  it('the hook refuses a bad signature, accepts a good one, and never echoes a secret', async () => {
    const { POST } = await import('@/app/api/hooks/oms/route');
    const body = JSON.stringify({ event: 'erp.events_available', data: { latest_seq: 7 } });
    const send = (secret: string | null, tsOffset = 0) => {
      const ts = String(Date.now() + tsOffset);
      return POST(new Request('http://x/api/hooks/oms', { method: 'POST', body, headers: { 'x-zaki-timestamp': ts, ...(secret ? { 'x-zaki-signature': sign(secret, ts, body) } : {}) } }));
    };
    // nothing typed yet → fail closed
    expect((await send(SIGNING)).status).toBe(401);
    await saveLink(c(), OMS, { signing: SIGNING }, null);
    expect((await send(null)).status).toBe(401);
    expect((await send('test-the-wrong-secret')).status).toBe(401);
    expect((await send(SIGNING, -10 * 60_000)).status).toBe(401); // a recording from ten minutes ago
    const ok = await send(SIGNING);
    expect(ok.status).toBe(202);
    for (const r of [ok, await send('test-the-wrong-secret')]) expect(await r.text()).not.toContain(SIGNING);
    expect((await c().cursor.findUniqueOrThrow({ where: { source: OMS } })).latestSeq).toBe(BigInt(7));
  });

  /* ── pulling from the stand-in ── */

  const fake = createFakeOms({ key: KEY, now: () => T0 });
  const setUp = async () => {
    await saveLink(c(), OMS, { url: URL_, key: KEY, signing: SIGNING, enabled: true }, null);
  };

  it('«جرّب الاتصال» and the first pull: sample stores arrive tagged as a sample, read-only, and the link is شغّال', async () => {
    await setUp();
    expect(await testConnection(c(), { fetcher: fake.fetch })).toEqual({ ok: true, message: 'الاتصال شغّال (الطرف الثاني تجريبي)' });
    const reg = await pullRegistry(c(), { fetcher: fake.fetch, now: T0 });
    expect(reg).toEqual({ status: 'OK', stores: 3 });
    const stores = await c().storeMirror.findMany({ where: { source: OMS } });
    expect(stores).toHaveLength(3);
    expect(stores.every((s) => s.isSample)).toBe(true);
    expect((await c().registrySnapshot.findUniqueOrThrow({ where: { source: OMS } })).data).toHaveProperty('products');
    const res = await pullEvents(c(), { fetcher: fake.fetch, now: T0 });
    expect(res).toMatchObject({ status: 'OK' });
    expect((await c().systemLink.findUniqueOrThrow({ where: { code: OMS } })).standIn).toBe(true);
  });

  it('the registry is read page by page: every product lands in the snapshot, not only the first page', async () => {
    // the order system pages products by id; here one product a page, so four pages for the example's four
    const asked: string[] = [];
    const onePerPage: typeof fake.fetch = async (input, init) => {
      const u = new URL(String(input));
      if (u.pathname.endsWith('/erp/registry')) { u.searchParams.set('products_limit', '1'); asked.push(u.searchParams.get('products_after') ?? '-'); }
      return fake.fetch(u.toString(), init);
    };
    expect(await pullRegistry(c(), { fetcher: onePerPage, now: T0 })).toMatchObject({ status: 'OK' });
    const snap = (await c().registrySnapshot.findUniqueOrThrow({ where: { source: OMS } })).data as { products: { id: string }[]; next_products_after: unknown };
    expect(snap.products).toHaveLength(4);
    expect(new Set(snap.products.map((p) => p.id)).size).toBe(4);
    expect(snap.next_products_after).toBeNull();
    expect(asked).toHaveLength(4);
    expect(asked[0]).toBe('-');
  });

  it('a registry cursor that does not move is a failure, not an endless loop', async () => {
    const stuck: typeof fake.fetch = async (input, init) => {
      const u = new URL(String(input));
      const res = await fake.fetch(u.toString(), init);
      if (!u.pathname.endsWith('/erp/registry')) return res;
      const body = (await res.json()) as { data: Record<string, unknown> };
      return new Response(JSON.stringify({ ...body, data: { ...body.data, next_products_after: 'same-id' } }), { status: 200, headers: res.headers });
    };
    expect(await pullRegistry(c(), { fetcher: stuck, now: T0 })).toMatchObject({ status: 'FAILED' });
    expect(await pullRegistry(c(), { fetcher: fake.fetch, now: T0 })).toMatchObject({ status: 'OK' }); // and the next good pass heals the card
  });

  it('the key and the signing secret never appear in what the screen is given', async () => {
    const cards = await linkCards(c(), T0);
    const text = JSON.stringify(cards);
    expect(text).not.toContain(KEY);
    expect(text).not.toContain(SIGNING);
    expect(text).not.toContain('127.0.0.1');
    const oms = cards.find((x) => x.code === OMS)!;
    expect(oms.key).toMatchObject({ isSet: true, hint: '1234' });
    expect(oms.signing).toMatchObject({ isSet: true, hint: '9876' });
    // stored sealed, and the audit trail holds no value
    const secret = await c().secret.findUniqueOrThrow({ where: { key: 'link.OMS.key' } });
    expect(secret.sealed).not.toContain(KEY);
    expect(JSON.stringify(await c().auditLog.findMany())).not.toContain(KEY);
    // and an answer that echoes the key back is scrubbed before it is kept
    const echo = (async () => new Response(`bad key ${KEY}`, { status: 500 })) as unknown as typeof fetch;
    await pullEvents(c(), { fetcher: echo, now: T0 });
    const failing = await c().systemLink.findUniqueOrThrow({ where: { code: OMS } });
    expect(failing.lastError).toBeTruthy();
    expect(failing.lastError).not.toContain(KEY);
    await pullEvents(c(), { fetcher: fake.fetch, now: T0 }); // back to well
  });

  it('cutting the link for ten minutes and restoring it loses nothing and duplicates nothing', async () => {
    fake.play(); // orders confirmed
    await pullEvents(c(), { fetcher: fake.fetch, now: minutes(0) });
    const before = await c().inbox.count({ where: { source: OMS } });
    expect(before).toBe(fake.eventCount());

    fake.setOutage(true);
    fake.play(); fake.play(); fake.play(); // three more days happen while the link is cut
    for (const m of [1, 4, 9]) {
      const r = await pullEvents(c(), { fetcher: fake.fetch, now: minutes(m) });
      expect(r.status).toBe('FAILED');
    }
    let cards = await linkCards(c(), minutes(10));
    expect(cards.find((x) => x.code === OMS)!.health).toBe('DOWN');
    expect((await c().inbox.count({ where: { source: OMS } }))).toBe(before); // nothing arrived, nothing lost yet
    // an hour of failing turns the card red
    await pullEvents(c(), { fetcher: fake.fetch, now: minutes(62) });
    cards = await linkCards(c(), minutes(63));
    expect(cards.find((x) => x.code === OMS)!.health).toBe('RED');

    fake.setOutage(false);
    const back = await pullEvents(c(), { fetcher: fake.fetch, now: minutes(70) });
    expect(back.status).toBe('OK');
    const rows = await c().inbox.findMany({ where: { source: OMS }, orderBy: { seq: 'asc' } });
    expect(rows).toHaveLength(fake.eventCount()); // every event, once
    expect(rows.map((r) => Number.parseInt(String(r.seq), 10))).toEqual(Array.from({ length: fake.eventCount() }, (_, i) => i + 1));
    expect(new Set(rows.map((r) => r.key)).size).toBe(rows.length);
    expect((await c().cursor.findUniqueOrThrow({ where: { source: OMS } })).lastSeq).toBe(BigInt(fake.latestSeq()));
    cards = await linkCards(c(), minutes(71));
    expect(cards.find((x) => x.code === OMS)!.health).toBe('OK');
    // pulling again changes nothing
    const again = await pullEvents(c(), { fetcher: fake.fetch, now: minutes(72) });
    expect(again).toMatchObject({ status: 'OK', stored: 0 });
    expect(await c().inbox.count({ where: { source: OMS } })).toBe(rows.length);
  });

  it('a hole in the other system\'s log stops the ERP, shows as a gap, and nothing is skipped on its own', async () => {
    fake.play();
    const hole = fake.latestSeq(); // the last event of that day never gets served
    fake.addHole(hole);
    fake.play();
    await pullEvents(c(), { fetcher: fake.fetch, now: minutes(80) });
    const st = await inboxStatus(c(), OMS);
    expect(st.gapAt).toBe(BigInt(hole));
    expect(st.lastSeq).toBe(BigInt(hole - 1));
    fake.clearHoles();
    await pullEvents(c(), { fetcher: fake.fetch, now: minutes(81) });
    expect((await inboxStatus(c(), OMS)).gapAt).toBeNull();
    expect((await c().cursor.findUniqueOrThrow({ where: { source: OMS } })).lastSeq).toBe(BigInt(fake.latestSeq()));
  });

  /* ── the outbox ── */

  it('delivery waits and retries through an outage, in order per key, and lands exactly once', async () => {
    // the product links that reading the registry queued (S13 pushes them to the stand-in at once) are sent first, so only this test's messages are in the outbox
    for (let i = 0; i < 6; i++) await deliverOutbox(c(), OMS, { fetcher: fake.fetch, now: minutes(95) });
    const m1 = await enqueue(c(), { target: OMS, method: 'PUT', path: 'api/v1/erp/mirror', orderingKey: 'mirror', body: { countries: [] } });
    await enqueue(c(), { target: OMS, method: 'PUT', path: 'api/v1/erp/restock', orderingKey: 'restock', body: { items: [] } });
    fake.setOutage(true);
    const t = minutes(100);
    expect(await deliverOutbox(c(), OMS, { fetcher: fake.fetch, now: t })).toMatchObject({ delivered: 0, failed: 2 });
    // not due yet: nothing is tried again before its wait is over
    expect(await deliverOutbox(c(), OMS, { fetcher: fake.fetch, now: new Date(t.getTime() + 1000) })).toMatchObject({ failed: 0, waiting: 2 });
    fake.setOutage(false);
    expect(await deliverOutbox(c(), OMS, { fetcher: fake.fetch, now: minutes(101) })).toMatchObject({ delivered: 2, failed: 0 });
    expect(fake.received().mirror).toHaveLength(1);
    expect(fake.received().restock).toHaveLength(1);
    expect(await deliverOutbox(c(), OMS, { fetcher: fake.fetch, now: minutes(102) })).toMatchObject({ delivered: 0 });
    // the same Idempotency-Key sent again (a lost answer) is answered from memory, not applied twice
    const conn = (await connOf(c(), OMS))!;
    await omsSend(conn, 'PUT', 'api/v1/erp/mirror', { countries: [] }, m1, fake.fetch);
    expect(fake.received().mirror).toHaveLength(1);
  });

  it('messages of one key written back to back keep their order, even inside one millisecond', async () => {
    const keyName = `order-${Date.now()}`;
    for (let n = 0; n < 30; n++) await enqueue(c(), { target: 'ORDER_TEST', method: 'PUT', path: 'api/v1/erp/mirror', orderingKey: keyName, body: { n } });
    const rows = await c().outbox.findMany({ where: { orderingKey: keyName }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] });
    expect(rows.map((r) => (r.body as { n: number }).n)).toEqual(Array.from({ length: 30 }, (_, n) => n));
  });

  it('one message that keeps failing holds back only its own key, never the others, and never skips ahead', async () => {
    const calls: string[] = [];
    const flaky = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const u = String(input);
      calls.push(u);
      if (u.includes('/mirror')) return new Response('{}', { status: 500 });
      return fake.fetch(input, init);
    }) as typeof fetch;
    await enqueue(c(), { target: OMS, method: 'PUT', path: 'api/v1/erp/mirror', orderingKey: 'mirror', body: { n: 1 } });
    await enqueue(c(), { target: OMS, method: 'PUT', path: 'api/v1/erp/mirror', orderingKey: 'mirror', body: { n: 2 } });
    await enqueue(c(), { target: OMS, method: 'PUT', path: 'api/v1/erp/restock', orderingKey: 'restock', body: { items: [{ product_id: 'p', expected_on: null, expected_qty: null }] } });
    const r = await deliverOutbox(c(), OMS, { fetcher: flaky, now: minutes(110) });
    expect(r).toMatchObject({ delivered: 1, failed: 1 });
    expect(calls.filter((u) => u.includes('/mirror'))).toHaveLength(1); // the second mirror message was not tried past the first
    expect(backoffSeconds(0, 5, 900)).toBe(5);
    expect(backoffSeconds(3, 5, 900)).toBe(40);
    expect(backoffSeconds(30, 5, 900)).toBe(900); // grows, then stays: there is no number of tries after which it gives up
    // later it heals and both mirror messages land, oldest first
    const mirrorsBefore = fake.received().mirror.length;
    await deliverOutbox(c(), OMS, { fetcher: fake.fetch, now: minutes(130) });
    await deliverOutbox(c(), OMS, { fetcher: fake.fetch, now: minutes(131) });
    const got = fake.received().mirror.slice(mirrorsBefore) as { n: number }[];
    expect(got.map((b) => b.n)).toEqual([1, 2]);
  });

  it('a country created while the link is on is queued for the order system in the same step; with the link off nothing is queued', async () => {
    const before = await c().outbox.count();
    await createRow(c(), 'countries', { name: 'بلد تجريبي ج', code: 'xc', currencyCode: 'xcc', minorUnit: '2', timezone: 'UTC' }, null);
    expect(await c().outbox.count()).toBe(before + 1);
    const last = await c().outbox.findFirstOrThrow({ orderBy: { createdAt: 'desc' } });
    expect(last.path).toBe('api/v1/erp/mirror');
    expect(JSON.stringify(last.body)).toContain('بلد تجريبي ج');
    await c().systemLink.update({ where: { code: OMS }, data: { enabled: false } });
    await createRow(c(), 'countries', { name: 'بلد تجريبي د', code: 'xd', currencyCode: 'xdd', minorUnit: '2', timezone: 'UTC' }, null);
    expect(await c().outbox.count()).toBe(before + 1);
    await c().systemLink.update({ where: { code: OMS }, data: { enabled: true } });
  });

  /* ── the first import ── */

  it('«استيراد أولي»: refuses sample data; with real data it creates countries and warehouses with the same ids, reports clashes, and is repeatable', async () => {
    expect((await importRegistry(c(), null)).conflicts[0]).toContain('تجريبية');
    // a copy of the stand-in that does not say what it is: the registry then counts as real
    const plain = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const r = await fake.fetch(input, init);
      const headers = new Headers(r.headers);
      headers.delete('x-stand-in');
      return new Response(await r.text(), { status: r.status, headers });
    }) as typeof fetch;
    await c().country.deleteMany({ where: { code: { in: ['XC', 'XD'] } } }).catch(() => undefined);
    await pullRegistry(c(), { fetcher: plain, now: minutes(140) });
    await pullEvents(c(), { fetcher: plain, now: minutes(140) });
    expect((await c().systemLink.findUniqueOrThrow({ where: { code: OMS } })).standIn).toBe(false);
    // the fixture warehouse of the stock events gives way: the import creates the real one with the order system's id
    await c().warehouse.delete({ where: { id: 'wh-a1' } });
    await c().country.deleteMany({ where: { code: 'XQ' } });
    const r = await importRegistry(c(), null);
    expect(r).toMatchObject({ countries: 2, warehouses: 2, conflicts: [] });
    const a = await c().country.findUniqueOrThrow({ where: { id: 'ctry-a' } });
    expect(a).toMatchObject({ code: 'XA', currencyCode: 'XAA', minorUnit: 3 });
    expect((await c().warehouse.findUniqueOrThrow({ where: { id: 'wh-a1' } })).countryId).toBe('ctry-a');
    expect(await importRegistry(c(), null)).toMatchObject({ countries: 0, warehouses: 0 });
    expect(await c().auditLog.count({ where: { action: 'links.import_registry' } })).toBe(2);
  });
});
