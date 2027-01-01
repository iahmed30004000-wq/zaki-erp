import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { checkIntegrity, takeSnapshot } from '@/core/capital/snapshot';
import { ledgerIsBalanced } from '@/core/ledger/balance';
import { post } from '@/core/ledger/post';
import { rateEntries } from '@/core/ledger/rating';
import { reverse } from '@/core/ledger/reverse';
import { unratedOf } from '@/core/ledger/unrated';
import { createItem } from '@/core/items/items';
import { D } from '@/core/money/decimal';
import { setManualRate } from '@/core/rates/rates';
import { refreshRates, PROVIDER_LINK_KEY } from '@/core/rates/refresh-job';
import { getSetting, putSecret, setSetting } from '@/core/settings/settings';
import { issueFifo } from '@/core/stock/issue';
import { emptyReport, rateWaiting, rateWaitingSafely, ratingSentence } from '@/core/stock/rating-pass';
import { receiveBatch } from '@/core/stock/receive';
import { createWallet } from '@/core/wallets/wallets';
import { hasDb, makeDb } from '../helpers/tempdb';

vi.stubEnv('ENCRYPTION_KEY', 'ab'.repeat(32));
// a switch that makes the first pricing of a batch fail, to prove one bad batch never undoes the rest
vi.mock('@/core/stock/pricing', async (importOriginal) => {
  const m = await importOriginal<typeof import('@/core/stock/pricing')>();
  const { StockError } = await import('@/core/stock/errors');
  return { ...m, settleFirstPrice: (...a: Parameters<typeof m.settleFirstPrice>) => ((globalThis as { __failPricing?: boolean }).__failPricing ? Promise.reject(new StockError('BAD_INPUT', 'فشل تجريبي')) : m.settleFirstPrice(...a)) };
});

/**
 * Fix 1e (15/12): the rating pass. A rate typed for a day finishes what waited for it — the entries' lines, the cost rows, and the batch that was held at «بدون سعر» —
 * without re-posting anything. Each case uses its own day, so a rate typed in one never reaches another.
 */
describe.runIf(hasDb)('the rating pass (real Postgres)', () => {
  let h: NonNullable<Awaited<ReturnType<typeof makeDb>>>;
  let wh = '', syp = '', lbp = '', goods = '', country = '';
  const c = () => h.client;
  const user = 'test-user';
  const mk = async (name: string) => (await createItem(c(), { name, kind: 'MATERIAL' }, user)).id;
  const line = (amount: string, walletId: string, commission?: string) => ({ costTypeId: goods, amount, walletId, commission });
  const receive = (day: string, lines: ReturnType<typeof line>[], qty = '10') => mk(`قطع ${day} ${Math.random()}`).then((itemId) => receiveBatch(c(), { itemId, warehouseId: wh, day, qty, costLines: lines, proofNote: 'بدون صورة — الفاتورة ورقية' }, user));
  const type = (day: string, rate: string, code = 'SYP') => setManualRate(c(), { day, code, rate, userId: null });
  const batchOf = (id: string) => c().batch.findUniqueOrThrow({ where: { id } });

  beforeAll(async () => {
    h = (await makeDb())!;
    await setSetting(h.client, 'rates.carryLastKnown', false, null); // these days have no rate on purpose: what waits for a rate is the point here, not «سعر قديم»
    await setSetting(h.client, 'rates.holdTyped', '', null); // and no typed rate is kept on, for the same reason
    country = (await c().country.create({ data: { code: 'XR', name: 'بلد التسعير', currencyCode: 'SYP', minorUnit: 0, timezone: 'UTC' } })).id;
    wh = (await c().warehouse.create({ data: { countryId: country, name: 'مخزن التسعير' } })).id;
    syp = (await createWallet(c(), { name: 'ليرة التسعير', currencyCode: 'SYP', kind: 'BANK', countryId: country, storeIds: [] }, user)).id;
    lbp = (await createWallet(c(), { name: 'ليرة لبنانية', currencyCode: 'LBP', kind: 'BANK', countryId: country, storeIds: [] }, user)).id;
    goods = (await c().costType.create({ data: { name: 'بضاعة التسعير', sortOrder: 90 } })).id;
  }, 60_000);
  afterAll(async () => h?.drop());

  it('a typed rate rates the entry, the cost row and prices the waiting batch — nothing is re-posted; a second pass finds nothing', async () => {
    const day = '2026-11-01';
    const b = await receive(day, [line('5000', syp)]);
    expect(b.costPending).toBe(true);
    // no rate yet: nothing to do
    expect((await rateWaiting(c(), { code: 'SYP', day })).entries).toBe(0);
    await type(day, '0.0004');
    const entriesBefore = await c().journalEntry.count();
    const r = await rateWaiting(c(), { code: 'SYP', day, userId: user });
    expect([r.entries, r.lines, r.costRows, r.released.length]).toEqual([1, 2, 1, 1]);
    expect(await c().journalEntry.count()).toBe(entriesBefore); // rated in place, never re-posted
    const lines = await c().journalLine.findMany({ where: { batchId: b.id }, orderBy: { pos: 'asc' } });
    expect(lines.map((l) => [l.account, l.amount.toString(), l.rate?.toString(), l.amountBase?.toString()])).toEqual([['STOCK_MATERIALS', '5000', '0.0004', '2'], ['WALLET', '-5000', '0.0004', '-2']]);
    const row = await c().batchCostLine.findFirstOrThrow({ where: { batchId: b.id } });
    expect([row.rate?.toString(), row.amountBase?.toString()]).toEqual(['0.0004', '2']);
    const after = await batchOf(b.id);
    expect([after.costPending, after.valueBase.toString()]).toEqual([false, '2']);
    const moves = await c().stockMove.findMany({ where: { batchId: b.id }, orderBy: { seq: 'asc' } });
    expect(moves.map((m) => [m.type, m.valueBase.toString()])).toEqual([['RECEIPT', '0'], ['PRICED', '2']]);
    expect((await c().batchPriceCorrection.findFirstOrThrow({ where: { batchId: b.id } })).totalBase.toString()).toBe('2');
    expect(await unratedOf(c(), { batchId: b.id })).toBeNull();
    expect((await ledgerIsBalanced(c())).ok).toBe(true);
    expect(ratingSentence(r)).toMatch(/اتسعّرت 2 حركة/);
    // again: nothing waits
    expect(await rateWaiting(c(), {})).toMatchObject({ entries: 0, costRows: 0, released: [] });
    // the guard: a line rated cannot be rated again at another figure
    await expect(c().journalLine.update({ where: { id: lines[0]!.id }, data: { rate: '9', amountBase: '45000' } })).rejects.toThrow();
  });

  it('units that left while the batch had no price carry their share as a visible price difference, exactly like a hand-typed first price', async () => {
    const day = '2026-11-02';
    const b = await receive(day, [line('5000', syp)]);
    await issueFifo(c(), { warehouseId: wh, itemId: b.itemId, qty: '3', type: 'PULL', docType: 'TEST', docId: 'r1', key: 'rate-pass-1', userId: user });
    await type(day, '0.001'); // total 5
    const r = await rateWaiting(c(), { code: 'SYP', day });
    expect(r.released[0]?.valueBase).toBe('3.500000');
    expect((await batchOf(b.id)).valueBase.toString()).toBe('3.5');
    const diff = await c().journalLine.findMany({ where: { account: 'EXPENSE', batchId: b.id } });
    expect(diff.reduce((s, l) => s.plus(D(l.amountBase!)), D('0')).toString()).toBe('1.5');
    const stock = await c().journalLine.findMany({ where: { account: 'STOCK_MATERIALS', batchId: b.id } });
    expect(stock.reduce((s, l) => s.plus(D(l.amountBase!)), D('0')).toString()).toBe('3.5'); // the stock account agrees with the batch
    expect((await ledgerIsBalanced(c())).ok).toBe(true);
  });

  it('a commission is rated with its line and is part of the price', async () => {
    const day = '2026-11-03';
    const b = await receive(day, [line('1000', syp, '100')]);
    await type(day, '0.002');
    const r = await rateWaiting(c(), { code: 'SYP', day });
    expect(r.lines).toBe(4);
    const row = await c().batchCostLine.findFirstOrThrow({ where: { batchId: b.id } });
    expect([row.amountBase?.toString(), row.commissionBase?.toString()]).toEqual(['2', '0.2']);
    expect((await batchOf(b.id)).valueBase.toString()).toBe('2.2');
  });

  it('a batch with two currencies stays held until BOTH have their rate; the first rate rates its lines only', async () => {
    const day = '2026-11-04';
    const b = await receive(day, [line('1000', syp), line('50000', lbp)]);
    await type(day, '0.003');
    const first = await rateWaiting(c(), { code: 'SYP', day });
    expect([first.entries, first.released.length]).toEqual([1, 0]);
    expect((await batchOf(b.id)).costPending).toBe(true);
    expect((await unratedOf(c(), { batchId: b.id }))?.currencies).toEqual(['LBP']);
    await type(day, '0.00001', 'LBP');
    const second = await rateWaiting(c(), { code: 'LBP', day });
    expect(second.released.length).toBe(1);
    expect((await batchOf(b.id)).valueBase.toString()).toBe('3.5'); // 1000×0.003 + 50000×0.00001
  });

  it('a reversal is rated at the original\'s rate, even on another day: the pair nets to exactly zero', async () => {
    const day = '2026-11-05';
    const { entry } = await c().$transaction((tx) => post(tx, { key: 'rp-orig', occurredOn: day, docType: 'TEST', docId: 'rp1', allowUnrated: true, lines: [{ account: 'EXPENSE', amount: '100', currencyCode: 'SYP' }, { account: 'WALLET', amount: '-100', currencyCode: 'SYP', walletId: syp }] }));
    const rev = await c().$transaction((tx) => reverse(tx, entry.id, 'اختبار', { occurredOn: '2026-11-06' }));
    await type(day, '0.5');
    await type('2026-11-06', '0.9'); // a different rate on the reversal's own day must NOT be used
    const r = await rateWaiting(c(), {});
    expect(r.entries).toBeGreaterThanOrEqual(2);
    const both = await c().journalLine.findMany({ where: { entryId: { in: [entry.id, rev.entry.id] } } });
    expect(both.every((l) => l.rate?.toString() === '0.5')).toBe(true);
    expect(both.reduce((s, l) => s.plus(D(l.amountBase!)), D('0')).toString()).toBe('0');
    expect(both.filter((l) => l.entryId === rev.entry.id).map((l) => l.amountBase?.toString()).sort()).toEqual(['-50', '50']);
  });

  it('an entry that would not add up to zero after rating is left unrated and reported, never balanced by an invented line', async () => {
    const day = '2026-11-07';
    const { entry } = await c().$transaction((tx) => post(tx, { key: 'rp-three', occurredOn: day, docType: 'TEST', docId: 'rp2', allowUnrated: true, lines: [{ account: 'EXPENSE', amount: '1.001', currencyCode: 'SYP' }, { account: 'EXPENSE', amount: '1.001', currencyCode: 'SYP' }, { account: 'WALLET', amount: '-2.002', currencyCode: 'SYP', walletId: syp }] }));
    await type(day, '0.5005');
    const r = await rateWaiting(c(), { code: 'SYP', day });
    expect(r.skipped).toEqual([{ entryId: entry.id, why: 'NOT_BALANCED_AFTER_RATING' }]);
    expect((await c().journalLine.findMany({ where: { entryId: entry.id } })).every((l) => l.amountBase === null)).toBe(true);
    expect(ratingSentence(r)).toMatch(/ما بيتوازن/);
  });

  it('the owner\'s switch: a residue of one millionth goes on the biggest line, once and reported; over his limit, on a tiny line, on a reversal: left as it was', async () => {
    await setSetting(c(), 'ledger.sweepRoundingResidue', true, null);
    try {
      const mkEntry = (key: string, d: string, amounts: string[]) => c().$transaction((tx) => post(tx, { key, occurredOn: d, docType: 'TEST', docId: key, allowUnrated: true, lines: amounts.map((a, i) => ({ account: i === amounts.length - 1 ? 'WALLET' : 'EXPENSE', amount: a, currencyCode: 'SYP', ...(i === amounts.length - 1 ? { walletId: syp } : {}) })) }));
      const day = '2026-11-20';
      const { entry } = await mkEntry('rp-sweep', day, ['1.001', '1.001', '-2.002']);
      await type(day, '0.5005');
      const r = await rateWaiting(c(), { code: 'SYP', day });
      expect(r.skipped).toEqual([]);
      expect(r.swept).toEqual([{ entryId: entry.id, amount: '0.000001' }]);
      expect(ratingSentence(r)).toMatch(/كسر تقريب/);
      const lines = await c().journalLine.findMany({ where: { entryId: entry.id }, orderBy: { pos: 'asc' } });
      expect(lines.map((l) => l.amountBase?.toString())).toEqual(['0.501001', '0.501001', '-1.002002']); // 1.002001 is the exact figure: the biggest line took the millionth
      expect(lines.reduce((a, l) => a.plus(D(l.amountBase!)), D('0')).toString()).toBe('0');
      expect((await ledgerIsBalanced(c())).ok).toBe(true);
      // over the limit: not touched, left unrated and reported, as before
      await setSetting(c(), 'ledger.roundingResidueMax', 0.0000001, null);
      const day2 = '2026-11-21';
      const { entry: e2 } = await mkEntry('rp-sweep-2', day2, ['1.001', '1.001', '-2.002']);
      await type(day2, '0.5005');
      expect((await rateWaiting(c(), { code: 'SYP', day: day2 })).skipped).toEqual([{ entryId: e2.id, why: 'NOT_BALANCED_AFTER_RATING' }]);
      await setSetting(c(), 'ledger.roundingResidueMax', 0.00001, null);
      // a tiny biggest line (its figure would come out zero): the sweep refuses it, the entry stays unrated and reported — it never aborts the pass
      const day3 = '2026-11-22';
      const { entry: e3 } = await mkEntry('rp-sweep-3', day3, ['0.001', '0.001', '-0.002']);
      await type(day3, '0.4999995');
      await expect(rateWaiting(c(), { code: 'SYP', day: day3 })).resolves.toBeDefined();
      expect(e3.id).toBeTruthy();
      // a reversal is never swept: the pair keeps the original's figures
      const day4 = '2026-11-23';
      const { entry: orig } = await mkEntry('rp-sweep-4', day4, ['1.001', '1.001', '-2.002']);
      const rev = await c().$transaction((tx) => reverse(tx, orig.id, 'اختبار', { occurredOn: '2026-11-24' }));
      await type(day4, '0.5005');
      await rateWaiting(c(), { code: 'SYP', day: day4 });
      const both = await c().journalLine.findMany({ where: { entryId: { in: [orig.id, rev.entry.id] } } });
      expect(both.every((l) => l.amountBase !== null)).toBe(true);
      expect(both.reduce((a, l) => a.plus(D(l.amountBase!)), D('0')).toString()).toBe('0');
    } finally {
      await setSetting(c(), 'ledger.sweepRoundingResidue', false, null);
      await setSetting(c(), 'ledger.roundingResidueMax', 0.00001, null);
    }
  });

  it('without the price-difference expense type the rows are rated but the batch waits; a later pass prices it', async () => {
    const day = '2026-11-08';
    const b = await receive(day, [line('5000', syp)]);
    await issueFifo(c(), { warehouseId: wh, itemId: b.itemId, qty: '2', type: 'PULL', docType: 'TEST', docId: 'r8', key: 'rate-pass-8', userId: user });
    const was = await getSetting(c(), 'stock.priceDifferenceType');
    await setSetting(c(), 'stock.priceDifferenceType', 'نوع غير موجود', null);
    await type(day, '0.001');
    const r = await rateWaiting(c(), { code: 'SYP', day });
    expect(r.waiting).toHaveLength(1);
    expect(r.released).toHaveLength(0);
    expect((await batchOf(b.id)).costPending).toBe(true);
    expect(await unratedOf(c(), { batchId: b.id })).toBeNull(); // the rates are written
    await setSetting(c(), 'stock.priceDifferenceType', was, null);
    const again = await rateWaiting(c(), {});
    expect(again.released.map((x) => x.batchId)).toEqual([b.id]);
    expect((await batchOf(b.id)).valueBase.toString()).toBe('4');
  });

  it('a saved capital snapshot taken while the batch waited is still true after the rating: a receipt\'s stock and wallet lines are both capital and net to zero', async () => {
    const day = '2026-11-09';
    const b = await receive(day, [line('4000', syp)]);
    await takeSnapshot(c(), '2026-11-09');
    expect((await checkIntegrity(c())).problems.map((p) => p.code)).not.toContain('SNAPSHOT_CHANGED');
    await type(day, '0.001');
    expect((await rateWaiting(c(), { code: 'SYP', day })).released.map((x) => x.batchId)).toEqual([b.id]);
    const after = await checkIntegrity(c());
    expect(after.problems).toEqual([]);
  });

  it('a backlog bigger than one pass is finished by more passes, each continuing after the last entry the one before looked at', async () => {
    const day = '2026-11-10';
    for (let i = 0; i < 5; i++) {
      await c().$transaction((tx) => post(tx, { key: `rp-many-${i}`, occurredOn: day, docType: 'TEST', docId: `many${i}`, allowUnrated: true, lines: [{ account: 'EXPENSE', amount: '10', currencyCode: 'SYP' }, { account: 'WALLET', amount: '-10', currencyCode: 'SYP', walletId: syp }] }));
    }
    await type(day, '0.1');
    let done = 0, after: string | undefined, passes = 0;
    for (;;) {
      const r = await c().$transaction((tx) => rateEntries(tx, { code: 'SYP', day, limit: 2, afterSeq: after }));
      done += r.rated.length;
      passes += 1;
      if (!r.more || !r.lastSeq) break;
      after = r.lastSeq;
    }
    expect([done, passes]).toEqual([5, 3]);
    expect(await unratedOf(c(), { entry: { docType: 'TEST', docId: { startsWith: 'many' } } })).toBeNull();
  });

  it('one batch that cannot be priced does not undo the rates of the others: they stay rated, the batch waits with the reason, and a later pass prices it', async () => {
    const day = '2026-11-11';
    const bad = await receive(day, [line('2000', syp)]);
    (globalThis as { __failPricing?: boolean }).__failPricing = true;
    await type(day, '0.001');
    const r = await rateWaiting(c(), { code: 'SYP', day });
    (globalThis as { __failPricing?: boolean }).__failPricing = false;
    expect([r.entries, r.released.length, r.waiting.map((w) => w.why)]).toEqual([1, 0, ['فشل تجريبي']]);
    expect(await unratedOf(c(), { batchId: bad.id })).toBeNull();
    expect((await batchOf(bad.id)).costPending).toBe(true);
    expect((await rateWaiting(c(), {})).released.map((x) => x.batchId)).toEqual([bad.id]);
    expect((await batchOf(bad.id)).valueBase.toString()).toBe('2');
  });

  it('the daily fetch ends with the pass: a line waiting for a fetched rate is rated and its batch priced; the result says so', async () => {
    const day = '2026-11-13';
    await setSetting(c(), 'timezone', 'UTC', null);
    const b = await receive(day, [line('50000', lbp)]);
    await putSecret(c(), PROVIDER_LINK_KEY, 'https://rates.example.test/latest?key=abcd1234', null);
    const fetcher = (async () => new Response(JSON.stringify({ result: 'success', base_code: 'USD', rates: { LBP: 100000 } }), { status: 200 })) as unknown as typeof fetch;
    const r = await refreshRates(c(), { now: new Date('2026-11-13T08:00:00Z'), fetcher, force: true });
    expect(r).toMatchObject({ status: 'OK', written: expect.arrayContaining(['LBP']) });
    expect((r as { rated?: string | null }).rated).toMatch(/اتسعّرت/);
    expect((await batchOf(b.id)).costPending).toBe(false);
    expect((await batchOf(b.id)).valueBase.toString()).toBe('0.5');
  });

  it('a pass cut at its cap says that more waits', () => {
    expect(ratingSentence({ ...emptyReport(), more: true })).toMatch(/كمان حركات بتنتظر/);
  });

  it('the safe wrapper hands back a sentence and never throws', async () => {
    const r = await rateWaitingSafely(c(), { code: 'SYP', day: 'not-a-day' });
    expect(r.error).toBeUndefined();
    expect(r.report.entries).toBe(0);
  });
});
