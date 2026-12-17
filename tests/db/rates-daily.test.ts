import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { PROVIDER_LINK_KEY } from '@/core/rates/refresh-job';
import { putSecret } from '@/core/settings/settings';
import { ratesOncePerDay } from '@/jobs/rates-daily';
import { hasDb, makeDb } from '../helpers/tempdb';

vi.stubEnv('ENCRYPTION_KEY', 'ab'.repeat(32));

describe.runIf(hasDb)('the daily fetch of exchange rates by the runner (real Postgres)', () => {
  let h: NonNullable<Awaited<ReturnType<typeof makeDb>>>;
  const c = () => h.client;
  let calls = 0;
  const fetcher = (async () => { calls += 1; return new Response(JSON.stringify({ result: 'success', base_code: 'USD', rates: { EUR: 0.9 } }), { status: 200 }); }) as unknown as typeof fetch;
  beforeAll(async () => { h = (await makeDb())!; }, 60_000);
  afterAll(async () => h?.drop());

  it('with no source written it does nothing; with one it fetches once, and asks again only after 24 hours', async () => {
    expect((await ratesOncePerDay(c(), { fetcher })).status).toBe('NO_PROVIDER');
    expect(calls).toBe(0);
    await putSecret(c(), PROVIDER_LINK_KEY, 'https://rates.example.test/latest?key=abcd1234', null);
    await c().setting.upsert({ where: { key: 'rates.currencies' }, create: { key: 'rates.currencies', value: 'EUR' }, update: { value: 'EUR' } });
    const t0 = new Date('2026-12-17T08:00:00Z');
    expect((await ratesOncePerDay(c(), { now: t0, fetcher })).status).toBe('OK');
    expect(calls).toBe(1);
    expect((await ratesOncePerDay(c(), { now: new Date(t0.getTime() + 3600_000), fetcher })).status).toBe('TOO_SOON'); // the runner wakes every minute: the gate holds
    expect(calls).toBe(1);
    expect((await ratesOncePerDay(c(), { now: new Date(t0.getTime() + 25 * 3600_000), fetcher })).status).toBe('OK');
    expect(calls).toBe(2);
  });
});
