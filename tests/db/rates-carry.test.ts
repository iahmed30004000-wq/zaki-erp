import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { Prisma } from '@prisma/client';
import { post, type EntryInput } from '@/core/ledger/post';
import { LedgerError } from '@/core/ledger/errors';
import { rateFor, rateRows, setManualRate } from '@/core/rates/rates';
import { setSetting } from '@/core/settings/settings';
import { rateWaiting } from '@/core/stock/rating-pass';
import { hasDb, makeDb } from '../helpers/tempdb';

vi.stubEnv('ENCRYPTION_KEY', 'ab'.repeat(32));

/** Decision 6 of 26/12, narrowed 29/12: a DAY OFF with no rate reads the last known rate of the few days before it, marked «سعر قديم»; a working day never does. */
describe.runIf(hasDb)('«سعر قديم»: the last known rate is read for a day with none (real Postgres)', () => {
  let h: NonNullable<Awaited<ReturnType<typeof makeDb>>>;
  const c = () => h.client;
  const tx = <T,>(fn: (t: Prisma.TransactionClient) => Promise<T>) => h.client.$transaction(fn, { timeout: 30_000, maxWait: 30_000 });
  beforeAll(async () => { h = (await makeDb())!; }, 60_000);
  afterAll(async () => h?.drop());

  const entry = (key: string, day: string, cur = 'JOD', over: Partial<EntryInput> = {}): EntryInput => ({
    key, occurredOn: day, docType: 'TEST', docId: key,
    lines: [
      { account: 'WALLET', amount: '100.000', currencyCode: cur, walletId: `w-${cur}` },
      { account: 'EQUITY_OPENING', amount: '-100.000', currencyCode: cur },
    ],
    ...over,
  });
  const code = async (p: Promise<unknown>) => (await p.then(() => null, (x: unknown) => x as LedgerError))?.code ?? null;

  it('Thursday has a rate, Saturday none: Saturday reads Thursday’s rate, marked carried from Thursday, and nothing is written for Saturday', async () => {
    await setManualRate(c(), { day: '2026-11-05', code: 'JOD', rate: '1.41', userId: null });
    const r = await rateFor(c(), '2026-11-07', 'JOD');
    expect([r?.kind, r?.from, r?.rate.toString()]).toEqual(['CARRIED', '2026-11-05', '1.41']);
    const { entry: e } = await tx((t) => post(t, entry('sat-1', '2026-11-07')));
    expect(e.lines.map((l) => l.rate?.toString())).toEqual(['1.41', '1.41']);
    expect(await c().exchangeRate.count({ where: { date: new Date('2026-11-07T00:00:00Z') } })).toBe(0);
    const row = (await rateRows(c(), '2026-11-07')).find((x) => x.code === 'JOD');
    expect([row?.today?.kind, row?.today?.from]).toEqual(['CARRIED', '2026-11-05']);
  });

  it('a typed rate for that day wins from then on; what was written keeps its rate', async () => {
    await setManualRate(c(), { day: '2026-11-07', code: 'JOD', rate: '1.42', userId: null });
    expect((await rateFor(c(), '2026-11-07', 'JOD'))?.kind).toBe('MANUAL');
    const { entry: e } = await tx((t) => post(t, entry('sat-3', '2026-11-07')));
    expect(e.lines[0]!.rate?.toString()).toBe('1.42');
    const old = await c().journalLine.findFirstOrThrow({ where: { entry: { key: 'sat-1' }, account: 'WALLET' } });
    expect(old.rate?.toString()).toBe('1.41');
  });

  it('a working day never carries: a currency typed by hand waits for that day’s rate; on a day off it carries', async () => {
    // 2026-11-09 is a Monday: JOD has no rate that day and is refused (or waits), even with Saturday's rate two days before
    expect(await rateFor(c(), '2026-11-09', 'JOD')).toBeNull();
    expect(await code(tx((t) => post(t, entry('mon-1', '2026-11-09'))))).toBe('RATE_REQUIRED');
    // a currency typed by hand that the owner does NOT hold «لحد ما أغيّره» (1/1/2027 holds SYP and USDT): it waits on a working day
    await setManualRate(c(), { day: '2026-11-05', code: 'TRY', rate: '0.0001', userId: null });
    await setManualRate(c(), { day: '2026-11-08', code: 'TRY', rate: '0.0001', userId: null }); // Sunday, a working day, one day before: still no carry
    const { entry: waits } = await tx((t) => post(t, { ...entry('try-mon', '2026-11-09', 'TRY'), allowUnrated: true }));
    expect(waits.lines.every((l) => l.rate === null)).toBe(true);
    // Friday is a day off (the owner's sample week): the same currency takes Thursday's rate
    expect((await rateFor(c(), '2026-11-06', 'TRY'))?.kind).toBe('CARRIED');
    // a public holiday the owner typed counts like the weekend
    await setSetting(c(), 'rates.holidays', '2026-11-09', null);
    try {
      expect((await rateFor(c(), '2026-11-09', 'JOD'))?.from).toBe('2026-11-07');
    } finally {
      await setSetting(c(), 'rates.holidays', '', null);
    }
  });

  it('a gap longer than the limit is refused as before; the switch off stops it at once; the limit is the owner’s', async () => {
    await setSetting(c(), 'rates.holidays', '2026-10-04,2026-10-05', null); // a Sunday and a Monday made days off for this test
    try {
      await setManualRate(c(), { day: '2026-10-01', code: 'EUR', rate: '1.1', userId: null });
      expect(await code(tx((t) => post(t, entry('far-1', '2026-10-05', 'EUR'))))).toBe('RATE_REQUIRED'); // 4 days > 3
      expect(await code(tx((t) => post(t, entry('near-1', '2026-10-04', 'EUR'))))).toBeNull(); // 3 days
      await setSetting(c(), 'rates.carryMaxDays', 4, null);
      expect(await code(tx((t) => post(t, entry('far-2', '2026-10-05', 'EUR'))))).toBeNull();
      await setSetting(c(), 'rates.carryMaxDays', 3, null);
      await setSetting(c(), 'rates.carryLastKnown', false, null);
      expect(await rateFor(c(), '2026-10-04', 'EUR')).toBeNull();
      expect(await code(tx((t) => post(t, entry('off-1', '2026-10-03', 'EUR'))))).toBe('RATE_REQUIRED');
      await setSetting(c(), 'rates.carryLastKnown', true, null);
    } finally {
      await setSetting(c(), 'rates.carryLastKnown', true, null);
      await setSetting(c(), 'rates.carryMaxDays', 3, null);
      await setSetting(c(), 'rates.holidays', '', null);
    }
  });

  it('never reaches forward', async () => {
    await setManualRate(c(), { day: '2026-09-10', code: 'GBP', rate: '1.3', userId: null });
    expect(await code(tx((t) => post(t, entry('fwd-1', '2026-09-09', 'GBP'))))).toBe('RATE_REQUIRED');
  });

  it('«خلّيه ماشي لحد ما أغيّره»: a held typed rate has no limit of days, beats the fetched one, never reaches back, and ends when it is unticked', async () => {
    await setManualRate(c(), { day: '2026-03-01', code: 'SYP', rate: '0.00658', userId: null }); // held by default, as USDT is
    const r = await rateFor(c(), '2026-07-20', 'SYP');
    expect([r?.kind, r?.from, r?.held, r?.rate.toString()]).toEqual(['CARRIED', '2026-03-01', true, '0.00658']);
    expect(await rateFor(c(), '2026-02-28', 'SYP')).toBeNull();
    expect(await code(tx((t) => post(t, entry('held-1', '2026-07-20', 'SYP'))))).toBeNull();
    const row = (await rateRows(c(), '2026-07-20')).find((x) => x.code === 'SYP');
    expect([row?.today?.held, row?.hold]).toEqual([true, true]);
    await c().exchangeRate.create({ data: { date: new Date('2026-07-20T00:00:00Z'), currencyCode: 'SYP', kind: 'AUTO', rate: '0.0082', source: 'auto' } });
    expect((await rateFor(c(), '2026-07-20', 'SYP'))?.rate.toString()).toBe('0.00658');
    await setManualRate(c(), { day: '2026-07-20', code: 'SYP', rate: '0.0065', userId: null });
    expect((await rateFor(c(), '2026-07-25', 'SYP'))?.rate.toString()).toBe('0.0065');
    await setSetting(c(), 'rates.holdTyped', '', null);
    expect(await rateFor(c(), '2026-07-25', 'SYP')).toBeNull();
  });

  it('a line that waits for a rate is never rated by a carried one; a typed rate rates it', async () => {
    await setSetting(c(), 'rates.carryLastKnown', false, null);
    await setManualRate(c(), { day: '2026-08-06', code: 'CHF', rate: '1.2', userId: null });
    const { entry: e } = await tx((t) => post(t, { ...entry('wait-1', '2026-08-08', 'CHF'), allowUnrated: true }));
    expect(e.lines.every((l) => l.rate === null)).toBe(true);
    await setSetting(c(), 'rates.carryLastKnown', true, null);
    await rateWaiting(c(), {});
    expect((await c().journalLine.findMany({ where: { entryId: e.id } })).every((l) => l.rate === null)).toBe(true);
    await setManualRate(c(), { day: '2026-08-08', code: 'CHF', rate: '1.25', userId: null });
    await rateWaiting(c(), { code: 'CHF', day: '2026-08-08' });
    expect((await c().journalLine.findMany({ where: { entryId: e.id } })).map((l) => l.rate?.toString())).toEqual(['1.25', '1.25']);
  });
});
