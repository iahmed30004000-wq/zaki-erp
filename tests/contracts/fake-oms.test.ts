import { spawnSync } from 'node:child_process';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import Ajv from 'ajv';
import { describe, expect, it } from 'vitest';
import { OMS_EVENT_TYPES } from '@/core/links/contract';
import { createFakeOms } from '../../tools/fake-oms/oms';

const KEY = 'test-fake-oms-key';
const DIR = join(process.cwd(), 'contracts/oms-erp.v1');
const ajv = new Ajv({ strict: false, validateFormats: false, allErrors: true });
for (const n of readdirSync(join(DIR, 'schemas'))) ajv.addSchema(JSON.parse(readFileSync(join(DIR, 'schemas', n), 'utf8')));
const valid = (schema: string, value: unknown) => {
  const v = ajv.getSchema(`${schema}.json`)!;
  expect(v(value), JSON.stringify(v.errors)).toBe(true);
};

const call = async (fake: ReturnType<typeof createFakeOms>, method: string, path: string, body?: unknown, idem?: string, key: string | null = KEY) => {
  const headers: Record<string, string> = {};
  if (key) headers.authorization = `Bearer ${key}`;
  if (idem) headers['idempotency-key'] = idem;
  const r = await fake.fetch(`http://oms.test${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: r.status, json: await r.json(), header: r.headers.get('x-stand-in') };
};
const op = (o: string, qty: number) => ({ op: o, warehouse_id: 'wh-a1', item_key: 'item-1', variant_key: 'var-1a', qty, doc: { type: 'PURCHASE', id: 'd-1', number: 'B-1' } });

describe('the stand-in order system', () => {
  it('every answer is marked as a stand-in, and a wrong key is refused', async () => {
    const fake = createFakeOms({ key: KEY });
    const ok = await call(fake, 'GET', '/api/v1/erp/registry');
    expect(ok.header).toBe('fake-oms');
    expect((await call(fake, 'GET', '/api/v1/erp/registry', undefined, undefined, 'test-wrong')).status).toBe(401);
    expect((await call(fake, 'GET', '/api/v1/erp/registry', undefined, undefined, null)).status).toBe(401);
  });

  it('what it answers fits the contract: registry, events (every event of every scripted day), counters, ad spend', async () => {
    const fake = createFakeOms({ key: KEY });
    valid('registry.response', (await call(fake, 'GET', '/api/v1/erp/registry')).json);
    for (let i = 0; i < fake.scriptLength; i++) fake.play();
    const events = (await call(fake, 'GET', '/api/v1/erp/events?after=0&limit=500')).json as { items: { type: string; data: unknown }[] };
    valid('events.response', events);
    const seen = new Set<string>();
    for (const e of events.items) {
      valid(`event.${e.type}`, e.data);
      seen.add(e.type);
    }
    for (const t of ['store.changed', 'stock.reserved', 'stock.shipped', 'stock.delivered', 'stock.return_received', 'order.facts', 'statement.matched', 'statement.approved', 'expense.recorded', 'payout.requested']) {
      expect(seen.has(t), t).toBe(true);
    }
    valid('counters.response', (await call(fake, 'GET', '/api/v1/erp/counters')).json);
    valid('ad-spend.response', (await call(fake, 'GET', '/api/v1/ad-spend?date_from=2026-01-01&date_to=2026-01-07')).json);
    // like the real door: without date_from / date_to it is a 400 (the ERP once sent from/to and never got a day of spend)
    expect((await call(fake, 'GET', '/api/v1/ad-spend?from=2026-01-01&to=2026-01-07')).status).toBe(400);
  });

  it('paging: after and limit are honoured and next_after moves on', async () => {
    const fake = createFakeOms({ key: KEY });
    fake.play();
    const p1 = (await call(fake, 'GET', '/api/v1/erp/events?after=0&limit=2')).json as { items: { seq: number }[]; next_after: number; latest_seq: number };
    expect(p1.items.map((e) => e.seq)).toEqual([1, 2]);
    const p2 = (await call(fake, 'GET', `/api/v1/erp/events?after=${p1.next_after}&limit=500`)).json as { items: { seq: number }[] };
    expect(p2.items[0]!.seq).toBe(3);
    expect(p2.items.at(-1)!.seq).toBe(p1.latest_seq);
  });

  it('the counters follow the reducer of 02 §3.3: reserve, ship, deliver, return sound, and the sum stays whole', async () => {
    const fake = createFakeOms({ key: KEY });
    const row = () => fake.counters().find((r) => r.item_key === 'item-1' && r.variant_key === 'var-1a')!;
    expect(row()).toMatchObject({ available: 10, reserved: 0, shipped: 0 });
    fake.play(); // T-1001 ×2 and T-1002 ×1 reserved
    expect(row()).toMatchObject({ available: 7, reserved: 3, shipped: 0 });
    fake.play(); // shipped
    expect(row()).toMatchObject({ available: 7, reserved: 0, shipped: 3 });
    fake.play(); // 2 delivered, 1 returned sound
    expect(row()).toMatchObject({ available: 8, reserved: 0, shipped: 0 });
    expect(row().available + row().reserved + row().shipped).toBe(8); // 10 − 2 delivered pieces
  });

  it('stock/apply: all ops of a call succeed or none; a refusal carries the current figure; the same key replays the same answer', async () => {
    const fake = createFakeOms({ key: KEY });
    const a = await call(fake, 'POST', '/api/v1/erp/stock/apply', { ops: [op('RECEIPT', 5)] }, 'k1');
    expect(a.status).toBe(200);
    valid('stock-apply.200', a.json);
    const replay = await call(fake, 'POST', '/api/v1/erp/stock/apply', { ops: [op('RECEIPT', 5)] }, 'k1');
    expect(replay.json).toEqual(a.json);
    expect(fake.counters().find((r) => r.variant_key === 'var-1a')!.available).toBe(15); // applied once
    const clash = await call(fake, 'POST', '/api/v1/erp/stock/apply', { ops: [op('RECEIPT', 9)] }, 'k1');
    expect(clash.status).toBe(422);
    const refused = await call(fake, 'POST', '/api/v1/erp/stock/apply', { ops: [op('RECEIPT', 1), op('ISSUE', 500)] }, 'k2');
    expect(refused.status).toBe(409);
    valid('stock-apply.409', refused.json);
    expect(fake.counters().find((r) => r.variant_key === 'var-1a')!.available).toBe(15); // the receipt of the same call was not kept
    expect((await call(fake, 'POST', '/api/v1/erp/stock/apply', { ops: [op('RECEIPT', 1)] })).status).toBe(400); // no Idempotency-Key
  });

  it('the write doors accept the contract\'s own examples', async () => {
    const fake = createFakeOms({ key: KEY });
    const ex = (n: string) => JSON.parse(readFileSync(join(DIR, 'examples', `${n}.json`), 'utf8'));
    for (const d of ['mirror', 'warehouse-links', 'product-links', 'reference-costs', 'restock']) {
      const r = await call(fake, 'PUT', `/api/v1/erp/${d}`, ex(`${d}.request`), `put-${d}`);
      expect(r.status, d).toBe(200);
      valid('ok.response', r.json);
    }
  });

  it('it holds no customer field, and the contract list of event types is the one the ERP knows', () => {
    const src = readFileSync(join(process.cwd(), 'tools/fake-oms/oms.ts'), 'utf8');
    expect(src).not.toMatch(/customer|phone|address|whatsapp|consignee/i);
    const types = readdirSync(join(DIR, 'schemas')).filter((n) => n.startsWith('event.') && !n.includes('erp.events_available')).map((n) => n.slice(6, -5));
    expect(types.sort()).toEqual([...OMS_EVENT_TYPES].sort());
  });

  it('the server refuses to start unless FAKE_OMS=yes, and no production image holds it', () => {
    const env = { ...process.env, FAKE_OMS: '', FAKE_OMS_PORT: '4999' };
    const r = spawnSync('npx', ['tsx', 'tools/fake-oms/server.ts'], { env, encoding: 'utf8', timeout: 30_000 });
    expect(r.status).toBe(1);
    expect(r.stderr).toContain('FAKE_OMS=yes');
    const docker = readFileSync(join(process.cwd(), 'Dockerfile'), 'utf8');
    expect(docker).not.toMatch(/tools|fake-oms/);
    expect(readFileSync(join(process.cwd(), '.dockerignore'), 'utf8').split('\n')).toContain('tools'); // the build context never holds it
  });
});
