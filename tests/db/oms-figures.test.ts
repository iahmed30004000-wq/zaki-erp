import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createFakeOms } from '../../tools/fake-oms/oms';
import { OMS } from '@/core/links/contract';
import { forgetFigures, omsBooks, omsMovements, omsStoreBooks, parseStoreBooks, problemOf, walletsTotal } from '@/core/links/oms/figures';
import { LinkError } from '@/core/links/oms-client';
import { saveLink } from '@/core/links/state';
import { setManualRate, todayOf } from '@/core/rates/rates';
import { hasDb, makeDb } from '../helpers/tempdb';

/**
 * «أرقام نظام الطلبات» (1/1/2027). What must hold:
 *   · what the order system answers is shown as it is, and a broken answer is never shown;
 *   · each refusal is its own problem (not linked · no such door yet · a key without the right · a refused key), never an old answer over it;
 *   · no answer at all: the last good answer with its time, or «ما رد»;
 *   · NOTHING is written: no ledger entry, no wallet, no row of any table that holds money or stock.
 */
vi.stubEnv('ENCRYPTION_KEY', 'ab'.repeat(32));
const KEY = 'test-fake-oms-key-FIGS';
const NOW = new Date('2026-12-10T12:00:00Z');
const later = (s: number) => new Date(NOW.getTime() + s * 1000);
const answer = (status: number, body: string | object, type = 'application/json') =>
  (async () => new Response(typeof body === 'string' ? body : JSON.stringify(body), { status, headers: { 'content-type': type } })) as typeof fetch;
const sample = () => JSON.parse(readFileSync(join(process.cwd(), 'contracts/oms-erp.v1/examples/books-store.response.json'), 'utf8')) as { data: Record<string, unknown> };

describe('reading the answer', () => {
  it('the contract’s own example is read whole', () => {
    const b = parseStoreBooks(sample().data);
    expect(b.profit).toEqual({ revenue: '1000.000', goodsCost: '300.000', shipping: '50.000', commissions: '20.000', expenses: '700.000', net: '-70.000' });
    expect(b.months.map((m) => [m.month, m.net])).toEqual([['2026-10', '13.000'], ['2026-11', '-85.000'], ['2026-12', '2.000']]);
    expect(b.partners.rows[0]).toMatchObject({ share: '60.00', draws: '90.000', balance: '-90.000' });
    expect(b.goods).toMatchObject({ inWarehouse: 110, onRoad: 14, valueOnRoad: '35.000' });
  });

  it('a field it does not know is ignored; a missing figure, or money sent as a number, is refused', () => {
    expect(() => parseStoreBooks({ ...sample().data, something_new: 1 })).not.toThrow();
    expect(() => parseStoreBooks({ ...sample().data, profit: { net: '1' } })).toThrow(LinkError);
    expect(() => parseStoreBooks({ ...sample().data, profit: { ...(sample().data.profit as object), net: -70 } })).toThrow(LinkError);
  });

  it('each refusal is its own problem', () => {
    const http = (status: number, body?: unknown) => problemOf(new LinkError('HTTP', 'x', status, body));
    expect(http(404, null)).toBe('OLD_DOOR'); // the order system before its update answers a page, with no code in it
    expect(http(404, { error: { code: 'NOT_FOUND' } })).toBe('UNKNOWN_ID');
    expect(problemOf(new LinkError('DOOR_MISSING', 'x', 404))).toBe('OLD_DOOR');
    expect(http(403, { error: { code: 'SCOPE_MISSING' } })).toBe('KEY_LACKS');
    expect(http(401)).toBe('KEY_REFUSED');
    for (const s of [429, 500, 503]) expect(http(s)).toBe('NO_ANSWER');
    expect(problemOf(new LinkError('BAD_ANSWER', 'x'))).toBe('NO_ANSWER');
    expect(problemOf(new Error('anything'))).toBe('NO_ANSWER');
  });
});

describe.runIf(hasDb)('asking the order system (real Postgres, stand-in order system)', () => {
  let h: NonNullable<Awaited<ReturnType<typeof makeDb>>>;
  const c = () => h.client;
  const fake = createFakeOms({ key: KEY, now: () => NOW });
  beforeAll(async () => { h = (await makeDb())!; }, 60_000);
  afterAll(async () => h?.drop());
  beforeEach(() => { forgetFigures(); fake.setOutage(false); });

  it('before the link is set up: «مش مربوط», and nobody is called', async () => {
    const never = vi.fn();
    expect(await omsBooks(c(), NOW, never as unknown as typeof fetch)).toEqual({ ok: false, problem: 'NOT_LINKED' });
    expect(never).not.toHaveBeenCalled();
    await saveLink(c(), OMS, { url: 'http://127.0.0.1:4010', key: KEY, enabled: true } as Parameters<typeof saveLink>[2], 'test');
  });

  it('the stores, the wallets, one store’s figures and a wallet’s movements arrive as the other side says them', async () => {
    const books = await omsBooks(c(), NOW, fake.fetch);
    if (!books.ok) throw new Error(books.problem);
    expect(books.old).toBe(false);
    expect(books.data.stores.map((s) => s.id)).toEqual(['store-a1', 'store-b1']);
    expect(books.data.wallets[0]).toEqual({ id: 'w-cash', name: 'صندوق تجريبي', currency: 'XAA', storeId: 'store-a1', active: true, opening: '100.000', in: '60.500', out: '20.000', balance: '140.500', movements: 3 });
    const store = await omsStoreBooks(c(), 'store-a1', NOW, fake.fetch);
    expect(store.ok && store.data.profit.net).toBe('-70.000');
    expect(await omsStoreBooks(c(), 'nobody', NOW, fake.fetch)).toEqual({ ok: false, problem: 'UNKNOWN_ID' });
    const moves = await omsMovements(c(), 'w-cash', '', NOW, fake.fetch);
    expect(moves.ok && moves.data.rows.map((m) => [m.id, m.out, m.reversed])).toEqual([['mv-3', false, false], ['mv-2', true, true], ['mv-1', false, false]]);
  });

  it('within half a minute the same question is not asked twice; after it, it is', async () => {
    const spy = vi.fn(fake.fetch);
    await omsBooks(c(), NOW, spy as unknown as typeof fetch);
    await omsBooks(c(), later(20), spy as unknown as typeof fetch);
    expect(spy).toHaveBeenCalledTimes(1);
    await omsBooks(c(), later(31), spy as unknown as typeof fetch);
    expect(spy).toHaveBeenCalledTimes(2);
  });

  it('no answer now: the last figures with their time, marked old; with nothing kept, «ما رد»', async () => {
    await omsBooks(c(), NOW, fake.fetch);
    fake.setOutage(true);
    const a = await omsBooks(c(), later(600), fake.fetch);
    expect(a).toMatchObject({ ok: true, old: true, at: NOW });
    expect(await omsStoreBooks(c(), 'store-a1', NOW, fake.fetch)).toEqual({ ok: false, problem: 'NO_ANSWER' });
    expect(await omsBooks(c(), later(13 * 3600), fake.fetch)).toEqual({ ok: false, problem: 'NO_ANSWER' });
  });

  it('a refusal is never covered by an old answer', async () => {
    await omsBooks(c(), NOW, fake.fetch);
    expect(await omsBooks(c(), later(60), answer(403, { error: { code: 'SCOPE_MISSING' } }))).toEqual({ ok: false, problem: 'KEY_LACKS' });
    expect(await omsBooks(c(), later(60), answer(401, { error: { code: 'TOKEN_INVALID' } }))).toEqual({ ok: false, problem: 'KEY_REFUSED' });
    expect(await omsBooks(c(), later(60), answer(404, '<html>not found</html>', 'text/html'))).toEqual({ ok: false, problem: 'OLD_DOOR' });
  });

  it('the wallets added up: each currency at today’s rate; one with no rate is named and left out', async () => {
    const day = await todayOf(c());
    await setManualRate(c(), { code: 'XAA', day, rate: '1.5', userId: 'test' });
    const books = await omsBooks(c(), NOW, fake.fetch);
    if (!books.ok) throw new Error(books.problem);
    const t = await walletsTotal(c(), books.data.wallets, day);
    expect(t.base).toBe('USD');
    expect(t.total).toBe('210.75'); // 140.500 × 1.5
    expect(t.currencies).toEqual([
      { code: 'XAA', amount: '140.500', inBase: '210.75' },
      { code: 'XBB', amount: '-250.000', inBase: null },
      { code: 'XCCX', amount: '0.000', inBase: null },
    ]);
  });

  it('reading writes nothing: no wallet, no entry, no move, no batch, no inbox row', async () => {
    const counts = async () => Promise.all([c().wallet.count(), c().journalEntry.count(), c().journalLine.count(), c().batch.count(), c().inbox.count(), c().auditLog.count()]);
    const before = await counts();
    await omsBooks(c(), NOW, fake.fetch);
    await omsStoreBooks(c(), 'store-a1', NOW, fake.fetch);
    await omsMovements(c(), 'w-cash', '', NOW, fake.fetch);
    expect(await counts()).toEqual(before);
  });
});

describe('the files that read them', () => {
  it('never write, and never reach the ledger, the capital or the profit', () => {
    for (const f of ['src/core/links/oms/figures.ts', 'src/app/(app)/money/oms-figures/page.tsx', 'src/app/(app)/money/oms-figures/wallets/[id]/page.tsx', 'src/components/screens/OmsFiguresScreen.tsx']) {
      const src = readFileSync(join(process.cwd(), f), 'utf8');
      expect(src, f).not.toMatch(/\b(db|client|tx)\.\w+\.(create|createMany|update|updateMany|upsert|delete|deleteMany)\(|\$(executeRaw|transaction)|\b(putSecret|setSetting|audit)\(/);
      expect(src, f).not.toMatch(/core\/(ledger|capital|profit)\/|'\.\.\/\.\.\/(ledger|capital|profit)\//);
    }
  });
});
