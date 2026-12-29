import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { putSecret, setSetting } from '@/core/settings/settings';
import { RateInputError, rateFor, rateRows, setManualRate } from '@/core/rates/rates';
import { PROVIDER_LINK_KEY, refreshRates } from '@/core/rates/refresh-job';
import { hasDb, makeDb } from '../helpers/tempdb';

vi.stubEnv('ENCRYPTION_KEY', 'ab'.repeat(32));

const answer = (rates: Record<string, number>, base = 'USD') =>
  (async () => new Response(JSON.stringify({ result: 'success', base_code: base, rates }), { status: 200 })) as unknown as typeof fetch;

describe.runIf(hasDb)('exchange rates (real Postgres)', () => {
  let h: NonNullable<Awaited<ReturnType<typeof makeDb>>>;
  beforeAll(async () => {
    h = (await makeDb())!;
    await setSetting(h.client, 'timezone', 'UTC', null);
  }, 60_000);
  afterAll(async () => h?.drop());
  const NOW = new Date('2026-12-10T08:00:00Z');

  it('the base currency is 1; a currency with no row has no rate (never a guess)', async () => {
    expect((await rateFor(h.client, '2026-12-10', 'USD'))!.rate.toString()).toBe('1');
    expect(await rateFor(h.client, '2026-12-10', 'JOD')).toBeNull();
  });

  it('a typed rate is saved, audited with the one it replaced, and refused when it is not a positive number', async () => {
    await setManualRate(h.client, { day: '2026-12-10', code: 'jod', rate: '1.41', userId: null });
    await setManualRate(h.client, { day: '2026-12-10', code: 'JOD', rate: '1.4123456789012345', userId: null });
    expect((await rateFor(h.client, '2026-12-10', 'JOD'))!.rate.toString()).toBe('1.412345678901');
    const rows = await h.client.auditLog.findMany({ where: { action: 'rate.manual' }, orderBy: { at: 'asc' } });
    expect(rows).toHaveLength(2);
    expect(JSON.stringify(rows[1].before)).toContain('1.41');
    for (const bad of ['0', '-1', 'abc', '1,5', '']) await expect(setManualRate(h.client, { day: '2026-12-10', code: 'JOD', rate: bad, userId: null }), bad).rejects.toBeInstanceOf(RateInputError);
    await expect(setManualRate(h.client, { day: '2026-12-10', code: 'USD', rate: '2', userId: null })).rejects.toBeInstanceOf(RateInputError);
    await expect(setManualRate(h.client, { day: '2026-13-40', code: 'JOD', rate: '2', userId: null })).rejects.toBeInstanceOf(RateInputError);
  });

  it('without a provider link the job does nothing; with one it writes today’s automatic rates and never SYP', async () => {
    expect(await refreshRates(h.client, { now: NOW })).toEqual({ status: 'NO_PROVIDER' });
    await putSecret(h.client, PROVIDER_LINK_KEY, 'https://rates.example.test/latest?key=abcd1234', null);
    const r = await refreshRates(h.client, { now: NOW, fetcher: answer({ JOD: 0.709, SYP: 13000, EUR: 0.9 }) });
    expect(r).toEqual({ status: 'OK', written: ['JOD'], skipped: ['SYP'] });
    const auto = await h.client.exchangeRate.findFirstOrThrow({ where: { currencyCode: 'JOD', kind: 'AUTO' } });
    expect(auto.rate.toString()).toBe('1.410437235543');
    expect(await h.client.exchangeRate.count({ where: { currencyCode: 'SYP' } })).toBe(0);
  });

  it('the typed rate of the day wins over the fetched one', async () => {
    expect((await rateFor(h.client, '2026-12-10', 'JOD'))!.rate.toString()).toBe('1.412345678901');
    expect((await rateFor(h.client, '2026-12-10', 'JOD'))!.kind).toBe('MANUAL');
  });

  it('it tries once in 24 hours, success or not; a failure writes no rate and the screen shows the earlier one', async () => {
    const calls = vi.fn(answer({ JOD: 0.7 }));
    expect(await refreshRates(h.client, { now: new Date('2026-12-10T20:00:00Z'), fetcher: calls })).toEqual({ status: 'TOO_SOON' });
    expect(calls).not.toHaveBeenCalled();

    const down = (async () => { throw new Error('offline'); }) as unknown as typeof fetch;
    const next = new Date('2026-12-11T09:00:00Z');
    expect(await refreshRates(h.client, { now: next, fetcher: down })).toMatchObject({ status: 'FAILED' });
    expect(await h.client.exchangeRate.count({ where: { date: new Date('2026-12-11T00:00:00Z') } })).toBe(0);
    const jod = (await rateRows(h.client, '2026-12-11')).find((r) => r.code === 'JOD')!;
    // «سعر قديم» (decision 6, days off only since 29/12): 2026-12-11 is a Friday, a day off of the sample week set here, so it reads the day before's
    await setSetting(h.client, 'rates.weekendDays', '5,6', null);
    expect(jod.today).toMatchObject({ kind: 'CARRIED', from: '2026-12-10' });
    const syp = (await rateRows(h.client, '2026-12-11')).find((r) => r.code === 'SYP')!;
    expect(syp).toMatchObject({ today: null, earlier: null, manualOnly: true });
  });

  it('a wrong shape, a plain http link and an error status are refused and written nowhere', async () => {
    const bad = (body: string, status = 200) => (async () => new Response(body, { status })) as unknown as typeof fetch;
    const t = (n: number) => new Date(`2026-12-${12 + n}T09:00:00Z`);
    expect(await refreshRates(h.client, { now: t(0), fetcher: bad('{"hello":1}') })).toMatchObject({ status: 'FAILED' });
    expect(await refreshRates(h.client, { now: t(1), fetcher: bad('nope') })).toMatchObject({ status: 'FAILED' });
    expect(await refreshRates(h.client, { now: t(2), fetcher: bad('{}', 500) })).toMatchObject({ status: 'FAILED' });
    await putSecret(h.client, PROVIDER_LINK_KEY, 'http://rates.example.test/latest', null);
    expect(await refreshRates(h.client, { now: t(3), fetcher: answer({ JOD: 0.7 }) })).toMatchObject({ status: 'FAILED', reason: expect.stringContaining('https') });
    expect(await h.client.exchangeRate.count({ where: { date: { gt: new Date('2026-12-11T00:00:00Z') } } })).toBe(0);
  });

  it('an old automatic rate is flagged after the stale limit', async () => {
    await h.client.exchangeRate.create({ data: { date: new Date('2026-11-01T00:00:00Z'), currencyCode: 'EUR', kind: 'AUTO', rate: '1.1' } });
    const eur = (await rateRows(h.client, '2026-12-10')).find((r) => r.code === 'EUR')!;
    expect(eur.stale).toBe(true);
  });
});
