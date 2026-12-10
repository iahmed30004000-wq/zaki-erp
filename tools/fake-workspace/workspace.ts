/**
 * A STAND-IN for the task system (مدير المهمات), for tests and `erp-test` only (S18). It speaks just what the ERP uses, as the real doors' contract says
 * (`docs/contracts/workspace-door.v1.md` and `v2`, read-only copies in the other repository): `GET /api/v1/boards`, `POST /api/v1/tasks`, `POST /api/v2/messages`, each behind a
 * Bearer key, each write needing an `Idempotency-Key` (the same key with the same body answers the same and creates nothing; a different body is 409).
 * It can also DELIVER an approved request to the ERP's signed hook (`/__fake/approve`). It never touches a real system.
 */
import { createHash } from 'node:crypto';

export interface FakeWorkspaceOptions {
  key: string;
  /** Where to deliver an approved request, and how to sign it. */
  approval?: { url: string; secret: string; sign: (secret: string, timestamp: string, raw: string) => string };
  fetcher?: typeof fetch;
}

interface Task { id: string; number: number; title: string; description?: string; boardId: string; priority: string; dueDate?: string; externalRef?: string }
const json = (status: number, body: unknown, headers: Record<string, string> = {}) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'x-stand-in': 'fake-oms', ...headers } });

export function createFakeWorkspace(opts: FakeWorkspaceOptions) {
  let tasks: Task[] = [];
  let cards: { topicKey: string; card: Record<string, unknown> }[] = [];
  let idem = new Map<string, { hash: string; status: number; body: unknown }>();
  let outage = false;
  let n = 0;
  const boards = [{ id: 'board-1', name: 'لوحة تجريبية' }, { id: 'board-2', name: 'لوحة ثانية' }];

  const reset = () => { tasks = []; cards = []; idem = new Map(); outage = false; n = 0; };

  async function handle(req: Request): Promise<Response> {
    const url = new URL(req.url);
    const path = url.pathname.replace(/\/+$/, '');
    if (req.headers.get('authorization') !== `Bearer ${opts.key}`) return json(401, { code: 'door.unauthorized' });
    if (path.startsWith('/__fake/')) {
      const what = path.slice('/__fake/'.length);
      if (what === 'state') return json(200, { tasks, cards });
      if (what === 'reset') { reset(); return json(200, { ok: true }); }
      if (what === 'outage') { outage = url.searchParams.get('on') === '1'; return json(200, { outage }); }
      if (what === 'approve' && opts.approval) {
        const raw = JSON.stringify({ event: 'approval.approved', data: { request_id: url.searchParams.get('request_id') ?? `req-${++n}`, purpose: url.searchParams.get('purpose') ?? 'مصروف تجريبي', amount_minor: Number.parseInt(url.searchParams.get('amount_minor') ?? '1250', 10), currency: url.searchParams.get('currency') ?? 'USD', box: url.searchParams.get('box') ?? 'الصندوق الأول', decided_at: Math.floor(Date.now() / 1000) } });
        const ts = String(Math.floor(Date.now() / 1000));
        const res = await (opts.fetcher ?? fetch)(opts.approval.url, { method: 'POST', headers: { 'content-type': 'application/json', 'x-zaki-timestamp': ts, 'x-zaki-signature': opts.approval.sign(opts.approval.secret, ts, raw) }, body: raw });
        return json(200, { delivered: res.status });
      }
      return json(404, { code: 'door.not_found' });
    }
    if (outage) return json(503, { code: 'door.busy' });
    if (req.method === 'GET' && path === '/api/v1/boards') return json(200, { data: boards });
    if (req.method !== 'POST' || (path !== '/api/v1/tasks' && path !== '/api/v2/messages')) return json(404, { code: 'door.not_found' });
    const k = req.headers.get('idempotency-key') ?? '';
    if (!k) return json(400, { code: 'door.idempotency_key_required' });
    if (!/^[A-Za-z0-9._:-]{8,128}$/.test(k)) return json(400, { code: 'door.idempotency_key_invalid' });
    const raw = await req.text();
    let body: Record<string, unknown>;
    try { body = JSON.parse(raw) as Record<string, unknown>; } catch { return json(400, { code: 'door.bad_json' }); }
    // «the same fields and values, in any order»
    const canon = (v: unknown): unknown => (Array.isArray(v) ? v.map(canon) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v as object).sort(([a], [b]) => (a < b ? -1 : 1)).map(([a, b]) => [a, canon(b)])) : v);
    const hash = createHash('sha256').update(`${path} ${JSON.stringify(canon(body))}`).digest('hex');
    const seen = idem.get(k);
    if (seen) return seen.hash === hash ? json(seen.status, seen.body, { 'idempotent-replayed': 'true' }) : json(409, { code: 'door.idempotency_conflict' });
    const done = (status: number, out: unknown) => { idem.set(k, { hash, status, body: out }); return json(status, out); };
    if (path === '/api/v1/tasks') {
      const title = typeof body.title === 'string' ? body.title.trim() : '';
      const boardId = typeof body.boardId === 'string' ? body.boardId : '';
      if (!title || !boardId) return json(422, { code: 'door.validation_failed' });
      if (!boards.some((b) => b.id === boardId)) return json(404, { code: 'door.board_not_found' });
      const t: Task = { id: `task-${tasks.length + 1}`, number: tasks.length + 1, title, boardId, priority: String(body.priority ?? 'NORMAL'), ...(typeof body.description === 'string' ? { description: body.description } : {}), ...(typeof body.dueDate === 'string' ? { dueDate: body.dueDate } : {}), ...(typeof body.externalRef === 'string' ? { externalRef: body.externalRef } : {}) };
      tasks.push(t);
      return done(201, { data: { ...t, status: 'open' } });
    }
    const card = body.card as Record<string, unknown> | undefined;
    if (typeof body.topicKey !== 'string' || !card || typeof card.title !== 'string') return json(422, { code: 'door.validation_failed' });
    cards.push({ topicKey: body.topicKey, card });
    return done(201, { data: { id: `msg-${cards.length}` } });
  }

  reset();
  return {
    handle,
    fetch: ((input: RequestInfo | URL, init?: RequestInit) => handle(new Request(input, init))) as typeof fetch,
    reset,
    tasks: () => tasks.map((t) => ({ ...t })),
    cards: () => cards.map((c) => ({ ...c })),
    setOutage: (on: boolean) => { outage = on; },
  };
}
export type FakeWorkspace = ReturnType<typeof createFakeWorkspace>;
