/**
 * The stand-in for the order system, built from `contracts/oms-erp.v1/examples/`. For tests and `erp-test` only — it is in no production image
 * (the Dockerfile copies `src/` and the build output, never `tools/`), and `server.ts` refuses to start unless `FAKE_OMS=yes`.
 *
 * What it does: answers the read doors from the contract's examples (and from its own log and counters), accepts the write doors with an
 * Idempotency-Key, keeps counters by the reducer rules of 02-architecture §3.3, serves the existing ad-spend door, and plays scripted days.
 * Every answer carries the header `X-Stand-In: fake-oms`, so the ERP knows what it is talking to and tags what it shows as a sample.
 * Its data is made-up: fictional countries, stores and currencies, and no personal field of any kind.
 */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const EXAMPLES = join(process.cwd(), 'contracts/oms-erp.v1/examples');
const example = <T = unknown>(name: string): T => JSON.parse(readFileSync(join(EXAMPLES, `${name}.json`), 'utf8')) as T;

export interface FakeEvent {
  seq: number;
  type: string;
  key: string;
  at: string;
  data: Record<string, unknown>;
}

interface Row {
  warehouse_id: string;
  item_key: string;
  variant_key: string;
  available: number;
  reserved: number;
  shipped: number;
  last_seq: number;
}

type Op = 'RECEIPT' | 'ISSUE' | 'CORRECT' | 'RESERVE' | 'RELEASE' | 'SHIP' | 'UNSHIP' | 'DELIVER' | 'RETURN_SOUND' | 'RETURN_LOST';

export interface FakeOptions {
  /** The bearer key the stand-in accepts. */
  key: string;
  now?: () => Date;
  /** Where and how to poke the ERP after new events (best effort). */
  poke?: { url: string; secret: string; fetcher?: typeof fetch; sign: (secret: string, ts: string, body: string) => string };
}

const rowKey = (w: string, i: string, v: string) => `${w}|${i}|${v}`;

export function createFakeOms(opts: FakeOptions) {
  const now = opts.now ?? (() => new Date());
  let events: FakeEvent[] = [];
  let nextSeq = 1;
  let rows = new Map<string, Row>();
  let idem = new Map<string, { hash: string; status: number; body: unknown }>();
  let outage = false;
  let booksRight = true;
  let day = 0;
  /** Seqs the log never serves (a hole, to test the ERP's refusal to skip). */
  const holes = new Set<number>();
  const applied: unknown[] = [];
  const received: Record<string, unknown[]> = { mirror: [], 'warehouse-links': [], 'product-links': [], 'reference-costs': [], restock: [] };

  const registry = () => {
    const r = example<{ system: string; version: string; generated_at: string; data: Record<string, unknown> }>('registry.response');
    // a second campaign with no product: the ERP must ask the owner what it sells («بدّها ربط بمنتج»)
    const data = r.data as { campaigns: Record<string, unknown>[] };
    const camp2 = { id: 'camp-2', code: 'CMP-2', external_id: 'ext-2', store_id: 'store-a1', product_id: null, platform: 'META', ad_account_id: 'acct-1' };
    return { ...r, generated_at: now().toISOString(), data: { ...r.data, campaigns: [...data.campaigns, camp2] } };
  };
  // like the real door: products paged by id (`products_limit`, 500 by default, 1 000 at most; `products_after` = the id the last page ended with)
  const registryPage = (url: URL) => {
    const r = registry();
    const all = [...(((r.data as Record<string, unknown>).products ?? []) as { id: string }[])].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
    const limit = Math.min(1000, Math.max(1, Number.parseInt(url.searchParams.get('products_limit') ?? '500', 10) || 500));
    const after = url.searchParams.get('products_after');
    const rest = after ? all.filter((p) => p.id > after) : all;
    const page = rest.slice(0, limit);
    return { ...r, data: { ...r.data, products: page, next_products_after: rest.length > limit ? page[page.length - 1]!.id : null } };
  };

  function reset() {
    events = [];
    nextSeq = 1;
    rows = new Map();
    idem = new Map();
    outage = false;
    booksRight = true;
    day = 0;
    statements = 0;
    holes.clear();
    applied.length = 0;
    for (const k of Object.keys(received)) received[k] = [];
    // The opening: ten pieces of the sample item in the first warehouse, and the sample stores announced.
    const first = rowOf('wh-a1', 'item-1', 'var-1a');
    first.available = 10;
    const reg = registry().data as unknown as { stores: Record<string, unknown>[] };
    for (const s of reg.stores) emit('store.changed', s);
  }

  const rowOf = (w: string, i: string, v: string): Row => {
    const k = rowKey(w, i, v);
    let r = rows.get(k);
    if (!r) {
      r = { warehouse_id: w, item_key: i, variant_key: v, available: 0, reserved: 0, shipped: 0, last_seq: 0 };
      rows.set(k, r);
    }
    return r;
  };

  /** The reducer of 02 §3.3. Returns the row after, or the refusal. */
  function reduce(op: Op, r: Row, q: number): { ok: true } | { ok: false } {
    switch (op) {
      case 'RECEIPT': r.available += q; break;
      case 'ISSUE': if (r.available < q) return { ok: false }; r.available -= q; break;
      case 'CORRECT': if (q < 0 && r.available < -q) return { ok: false }; r.available += q; break;
      case 'RESERVE': r.available -= q; r.reserved += q; break; // the sample country allows negative stock
      case 'RELEASE': r.reserved -= q; r.available += q; break;
      case 'SHIP': r.reserved -= q; r.shipped += q; break;
      case 'UNSHIP': r.shipped -= q; r.reserved += q; break;
      case 'DELIVER':
        // shipped first; a parcel that never got a waybill falls back to reserved, then available
        if (r.shipped >= q) r.shipped -= q;
        else if (r.reserved >= q) r.reserved -= q;
        else r.available -= q;
        break;
      case 'RETURN_LOST': r.shipped -= q; break;
      case 'RETURN_SOUND': r.shipped -= q; break; // the receiving row's `available += q` is done by the caller
    }
    r.last_seq += 1;
    return { ok: true };
  }

  function emit(type: string, data: Record<string, unknown>): FakeEvent {
    const seq = nextSeq++;
    const ev: FakeEvent = { seq, type, key: `oms:${type}:${seq}`, at: now().toISOString(), data };
    events.push(ev);
    return ev;
  }

  const stockData = (orderNo: string, wh: string, q: number, counterSeq: number, extra: Record<string, unknown> = {}) => ({
    order_id: `ord-${orderNo}`, order_number: orderNo, store_id: 'store-a1', order_item_id: `oi-${orderNo}`, warehouse_id: wh,
    item_key: 'item-1', variant_key: 'var-1a', qty: q, counter_seq: counterSeq, ...extra,
  });
  const facts = (orderNo: string, state: string, pieces: number, delivered: number) => ({
    order_id: `ord-${orderNo}`, order_number: orderNo, store_id: 'store-a1', country_id: 'ctry-a', currency: 'XAA', state, campaign_id: 'camp-1',
    lines: [{ order_item_id: `oi-${orderNo}`, item_key: 'item-1', variant_key: 'var-1a', pieces, delivered_pieces: delivered }], total: `${pieces * 12}.500`, delivery_fee: '2.000',
  });

  function stockEvent(type: string, op: Op, orderNo: string, q: number, extra: Record<string, unknown> = {}) {
    const r = rowOf('wh-a1', 'item-1', 'var-1a');
    reduce(op, r, q);
    return emit(type, stockData(orderNo, 'wh-a1', q, r.last_seq, extra));
  }

  /** One scripted day: orders confirmed → shipped → delivered and returned → statement matched and approved → a store expense → a payout. */
  const SCRIPT: (() => void)[] = [
    () => { stockEvent('stock.reserved', 'RESERVE', 'T-1001', 2); emit('order.facts', facts('T-1001', 'CONFIRMED', 2, 0)); stockEvent('stock.reserved', 'RESERVE', 'T-1002', 1); emit('order.facts', facts('T-1002', 'CONFIRMED', 1, 0)); },
    () => { stockEvent('stock.shipped', 'SHIP', 'T-1001', 2); emit('order.facts', facts('T-1001', 'SHIPPED', 2, 0)); stockEvent('stock.shipped', 'SHIP', 'T-1002', 1); emit('order.facts', facts('T-1002', 'SHIPPED', 1, 0)); },
    () => {
      stockEvent('stock.delivered', 'DELIVER', 'T-1001', 2); emit('order.facts', facts('T-1001', 'DELIVERED', 2, 2));
      const r = rowOf('wh-a1', 'item-1', 'var-1a'); reduce('RETURN_SOUND', r, 1); r.available += 1;
      emit('stock.return_received', { ...stockData('T-1002', 'wh-a1', 1, r.last_seq), to_warehouse_id: 'wh-a1', sound_qty: 1, damaged_qty: 0, missing_qty: 0, courier_fee_charged: '1.500' });
      emit('order.facts', facts('T-1002', 'RETURNED', 1, 0));
    },
    () => {
      const line = { order_item_id: 'oi-T-1001', item_key: 'item-1', variant_key: 'var-1a', delivered_pieces: 2 };
      emit('statement.matched', { statement_id: 'stm-1', store_id: 'store-a1', courier_code: 'COUR1', courier_name: 'شركة شحن تجريبية', currency: 'XAA', total: '23.000', orders: [{ order_id: 'ord-T-1001', collected: '25.000', courier_fee: '2.000', lines: [line] }] });
      emit('statement.approved', { statement_id: 'stm-1', receipts: [{ receipt_id: 'rcp-1', wallet_id: 'wal-1', amount: '23.000', currency: 'XAA', occurred_on: now().toISOString().slice(0, 10) }], gap: '0.000', gap_explanation_code: null });
    },
    () => { emit('expense.recorded', { expense_id: 'exp-1', store_id: 'store-a1', country_id: 'ctry-a', type_id: 'type-1', amount: '12.500', currency: 'XAA', wallet_id: 'wal-1', commission_amount: '0.250', occurred_on: now().toISOString().slice(0, 10), note: 'مصروف تجريبي' }); },
    () => { emit('payout.requested', { payout_id: 'pay-1', kind: 'COMMISSION', store_id: 'store-a1', wallet_id: 'wal-1', amount: '30.000', currency: 'XAA', period: now().toISOString().slice(0, 7), role: 'مؤكد طلبات' }); },
  ];

  /**
   * A statement of three orders, one of them with two products (02 §5.5): matched, then approved with two receipts into two wallets. The ids are the ones of the
   * stand-in's own registry (`item-1`, `item-2`, `wal-1`, `wal-2`); a second call plays `stm-s2`, and so on.
   */
  let statements = 0;
  function playStatement() {
    statements++;
    const id = `stm-s${statements}`;
    const day = now().toISOString().slice(0, 10);
    const line = (oi: string, item: string, pieces: number) => ({ order_item_id: oi, item_key: item, variant_key: '', delivered_pieces: pieces });
    emit('statement.matched', {
      statement_id: id, store_id: 'store-a1', courier_code: 'COUR1', courier_name: 'شركة شحن تجريبية', currency: 'XAA', total: '53.000',
      orders: [
        { order_id: `ord-${id}-1`, collected: '30.000', courier_fee: '3.000', lines: [line(`oi-${id}-1a`, 'item-1', 2), line(`oi-${id}-1b`, 'item-2', 1)] },
        { order_id: `ord-${id}-2`, collected: '14.000', courier_fee: '2.000', lines: [line(`oi-${id}-2a`, 'item-1', 1)] },
        { order_id: `ord-${id}-3`, collected: '14.000', courier_fee: '0.000', lines: [line(`oi-${id}-3a`, 'item-2', 1)] },
      ],
    });
    emit('statement.approved', {
      statement_id: id,
      receipts: [
        { receipt_id: `rcp-${id}-1`, wallet_id: 'wal-1', amount: '40.000', currency: 'XAA', occurred_on: day },
        { receipt_id: `rcp-${id}-2`, wallet_id: 'wal-2', amount: '13.000', currency: 'XAA', occurred_on: day },
      ],
      gap: '0.000', gap_explanation_code: null,
    });
    return id;
  }

  const json = (status: number, body: unknown) =>
    new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'x-stand-in': 'fake-oms' } });

  async function poke() {
    if (!opts.poke || events.length === 0) return;
    const body = JSON.stringify({ event: 'erp.events_available', data: { latest_seq: nextSeq - 1 } });
    const ts = String(now().getTime());
    try {
      await (opts.poke.fetcher ?? fetch)(opts.poke.url, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-zaki-event': 'erp.events_available', 'x-zaki-delivery': `fake-${nextSeq}`, 'x-zaki-timestamp': ts, 'x-zaki-signature': opts.poke.sign(opts.poke.secret, ts, body) },
        body,
      });
    } catch {
      /* the ERP also pulls every minute: a lost poke costs at most that */
    }
  }

  async function handle(req: Request): Promise<Response> {
    const url = new URL(req.url);
    const path = url.pathname.replace(/\/+$/, '');
    if (req.headers.get('authorization') !== `Bearer ${opts.key}`) return json(401, { code: 'auth.bad_key' });

    // control surface of the stand-in itself
    if (path.startsWith('/__fake/')) {
      const what = path.slice('/__fake/'.length);
      if (what === 'play') {
        const step = SCRIPT[day % SCRIPT.length];
        step?.();
        day++;
        await poke();
        return json(200, { day, latest_seq: nextSeq - 1 });
      }
      if (what === 'play-statement') { const id = playStatement(); await poke(); return json(200, { statement_id: id, latest_seq: nextSeq - 1 }); }
      if (what === 'reset') { reset(); return json(200, { ok: true }); }
      if (what === 'outage') { outage = url.searchParams.get('on') === '1'; return json(200, { outage }); }
      if (what === 'books-right') { booksRight = url.searchParams.get('on') !== '0'; return json(200, { booksRight }); }
      if (what === 'hole') { const s = Number.parseInt(url.searchParams.get('seq') ?? '', 10); if (s > 0) holes.add(s); return json(200, { holes: [...holes] }); }
      if (what === 'fill') { holes.clear(); return json(200, { holes: [] }); }
      if (what === 'state') return json(200, { day, latest_seq: nextSeq - 1, outage, holes: [...holes], rows: [...rows.values()], received, applied });
      return json(404, { code: 'door.not_found' });
    }
    if (outage) return json(503, { code: 'outage' });

    const door = path.replace(/^\/api\/v1\//, '');
    if (req.method === 'GET' && door === 'erp/registry') return json(200, registryPage(url));
    if (req.method === 'GET' && door === 'erp/events') {
      const after = Number.parseInt(url.searchParams.get('after') ?? '0', 10) || 0;
      const limit = Math.min(500, Math.max(1, Number.parseInt(url.searchParams.get('limit') ?? '200', 10) || 200));
      const page = events.filter((e) => e.seq > after && !holes.has(e.seq)).slice(0, limit);
      return json(200, { items: page, next_after: page.length ? page[page.length - 1]!.seq : after, latest_seq: nextSeq - 1 });
    }
    if (req.method === 'GET' && door === 'erp/counters') {
      const w = url.searchParams.get('warehouse_id');
      const afterKey = url.searchParams.get('after_key') ?? '';
      const limit = Math.min(500, Math.max(1, Number.parseInt(url.searchParams.get('limit') ?? '200', 10) || 200));
      const all = [...rows.entries()].filter(([k, r]) => (!w || r.warehouse_id === w) && k > afterKey).sort(([a], [b]) => (a < b ? -1 : 1));
      const page = all.slice(0, limit);
      return json(200, { items: page.map(([, r]) => r), next_after_key: all.length > limit ? page[page.length - 1]![0] : null });
    }
    // the order system's own figures, to show: the key's extra right can be taken away (`/__fake/books-right?on=0`) like a key made before the door existed
    if (req.method === 'GET' && (door === 'erp/books' || door === 'erp/books/movements')) {
      if (!booksRight) return json(403, { error: { code: 'SCOPE_MISSING' } });
      const fresh = (name: string) => ({ ...example<Record<string, unknown>>(name), generated_at: now().toISOString() });
      if (door === 'erp/books/movements') return url.searchParams.get('wallet_id') === 'w-cash' ? json(200, fresh('books-movements.response')) : json(404, { error: { code: 'NOT_FOUND' } });
      const store = url.searchParams.get('store_id');
      if (store === null) return json(200, fresh('books.response'));
      return store === 'store-a1' ? json(200, fresh('books-store.response')) : json(404, { error: { code: 'NOT_FOUND' } });
    }
    if (req.method === 'GET' && door === 'ad-spend') {
      // the real door needs date_from and date_to (YYYY-MM-DD, at most 31 days apart) and answers 400 without them: so does the stand-in
      const df = url.searchParams.get('date_from'); const dt = url.searchParams.get('date_to');
      if (!df || !dt || !/^\d{4}-\d{2}-\d{2}$/.test(df) || !/^\d{4}-\d{2}-\d{2}$/.test(dt) || dt < df) return json(400, { code: 'VALIDATION_FAILED', field: !df ? 'date_from' : 'date_to' });
      if ((Date.parse(dt) - Date.parse(df)) / 86_400_000 > 31) return json(400, { code: 'VALIDATION_FAILED', field: 'date_to' });
      // yesterday's spend of two campaigns (the first over two ads, as the platform reports it), in the days the caller asked for
      const y = new Date(now().getTime() - 86_400_000).toISOString().slice(0, 10);
      const row = (ad: string, campaign: string, spend: string) => ({ date: y, ad_id: ad, adset_id: `adset-${campaign}`, campaign_id: campaign, spend, currency: 'XAA', impressions: 1000, link_clicks: 20 });
      return json(200, { items: [row('ad-1', 'camp-1', '4.500'), row('ad-2', 'camp-1', '1.500'), row('ad-3', 'camp-2', '2.000')], next_cursor: null, as_of: now().toISOString() });
    }

    if (req.method === 'POST' || req.method === 'PUT') {
      const k = req.headers.get('idempotency-key');
      if (!k) return json(400, { code: 'idempotency.required' });
      const raw = await req.text();
      const hash = createHash('sha256').update(`${req.method} ${path} ${raw}`).digest('hex');
      const seen = idem.get(k);
      if (seen) return seen.hash === hash ? json(seen.status, seen.body) : json(422, { code: 'idempotency.key_reused' });
      let body: Record<string, unknown>;
      try { body = JSON.parse(raw) as Record<string, unknown>; } catch { return json(400, { code: 'body.bad' }); }
      const done = (status: number, out: unknown) => { idem.set(k, { hash, status, body: out }); return json(status, out); };

      if (req.method === 'POST' && door === 'erp/stock/apply') {
        const ops = (body.ops ?? []) as { op: Op; warehouse_id: string; item_key: string; variant_key: string; qty: number; doc: unknown }[];
        if (!Array.isArray(ops) || ops.length === 0) return done(400, { code: 'body.bad' });
        // all ops of one call succeed or none: work on copies
        const trial = new Map([...rows.entries()].map(([kk, r]) => [kk, { ...r }]));
        const out: unknown[] = [];
        const refused: Row[] = [];
        for (const o of ops) {
          const kk = rowKey(o.warehouse_id, o.item_key, o.variant_key);
          const r = trial.get(kk) ?? { warehouse_id: o.warehouse_id, item_key: o.item_key, variant_key: o.variant_key, available: 0, reserved: 0, shipped: 0, last_seq: 0 };
          trial.set(kk, r);
          if (!reduce(o.op, r, o.qty).ok) { refused.push({ ...r }); continue; }
          out.push({ warehouse_id: r.warehouse_id, item_key: r.item_key, variant_key: r.variant_key, available: r.available, reserved: r.reserved, shipped: r.shipped, seq: r.last_seq });
        }
        if (refused.length) return done(409, { code: 'NOT_ENOUGH_AVAILABLE', rows: refused.map((r) => ({ warehouse_id: r.warehouse_id, item_key: r.item_key, variant_key: r.variant_key, available: r.available, reserved: r.reserved, shipped: r.shipped })) });
        rows = trial;
        applied.push(...ops);
        return done(200, { applied: out });
      }
      const puts: Record<string, string> = { 'erp/mirror': 'mirror', 'erp/warehouse-links': 'warehouse-links', 'erp/product-links': 'product-links', 'erp/reference-costs': 'reference-costs', 'erp/restock': 'restock' };
      // like the real door (its lib/erp/links.ts), the whole call is refused for one bad link: an unknown product or store,
      // a variant that is not the product's own, a variant or warehouse named twice, more than 500 links / 3 000 variants
      if (req.method === 'PUT' && door === 'erp/product-links') {
        const known = new Map(((registry().data as Record<string, unknown>).products as { id: string; variants?: { id: string }[] }[]).map((pr) => [pr.id, new Set((pr.variants ?? []).map((v) => v.id))]));
        const links = (body.links ?? []) as { product_id: string; variants?: { variant_id: string }[] }[];
        if (!Array.isArray(links) || links.length > 500) return done(422, { code: 'VALIDATION_FAILED', field: 'links' });
        const named = new Set<string>();
        let count = 0;
        for (const l of links) {
          const own = known.get(l.product_id);
          if (!own) return done(422, { code: 'VALIDATION_FAILED', message: 'A product is not known' });
          for (const v of l.variants ?? []) {
            count++;
            if (!own.has(v.variant_id)) return done(422, { code: 'VALIDATION_FAILED', message: "A variant is not one of its product's variants" });
            if (named.has(v.variant_id)) return done(422, { code: 'VALIDATION_FAILED', message: 'A variant is named twice' });
            named.add(v.variant_id);
          }
        }
        if (count > 3000) return done(422, { code: 'VALIDATION_FAILED', field: 'variants' });
      }
      if (req.method === 'PUT' && door === 'erp/warehouse-links') {
        const stores = new Set(((registry().data as Record<string, unknown>).stores as { id: string }[]).map((x) => x.id));
        if (!stores.has(String(body.store_id))) return done(404, { code: 'NOT_FOUND', message: 'No such store' });
        const ws = ((body.links ?? []) as { warehouse_id: string }[]).map((l) => l.warehouse_id);
        if (new Set(ws).size !== ws.length) return done(422, { code: 'VALIDATION_FAILED', message: 'A warehouse is named twice' });
      }
      if (req.method === 'PUT' && puts[door]) {
        received[puts[door]!]!.push(body);
        return done(200, { ok: true });
      }
    }
    return json(404, { code: 'door.not_found' });
  }

  reset();

  return {
    handle,
    /** A `fetch` the ERP's client can be given in tests: it never touches the network. */
    fetch: ((input: RequestInfo | URL, init?: RequestInit) => handle(new Request(input, init))) as typeof fetch,
    reset,
    play: () => { SCRIPT[day % SCRIPT.length]?.(); day++; },
    playStatement,
    setOutage: (on: boolean) => { outage = on; },
    addHole: (seq: number) => holes.add(seq),
    clearHoles: () => holes.clear(),
    latestSeq: () => nextSeq - 1,
    eventCount: () => events.length,
    counters: () => [...rows.values()].map((r) => ({ ...r })),
    received: () => received,
    scriptLength: SCRIPT.length,
  };
}

export type FakeOms = ReturnType<typeof createFakeOms>;
