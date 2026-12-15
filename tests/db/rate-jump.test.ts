import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { checkRateJump } from '@/core/rates/jump';
import { setManualRate } from '@/core/rates/rates';
import { setSetting } from '@/core/settings/settings';
import { hasDb, makeDb } from '../helpers/tempdb';

vi.stubEnv('ENCRYPTION_KEY', 'ab'.repeat(32));

/** A typed rate far from the last known one asks first (a ×10 slip would rate every waiting movement for good). Reading only. */
describe.runIf(hasDb)('a typed rate far from the last one asks first (real Postgres)', () => {
  let h: NonNullable<Awaited<ReturnType<typeof makeDb>>>;
  const c = () => h.client;
  beforeAll(async () => {
    h = (await makeDb())!;
    await setManualRate(c(), { day: '2021-05-01', code: 'JOD', rate: '1.41', userId: null });
  }, 60_000);
  afterAll(async () => h?.drop());

  it('the first rate of a currency never asks; a small step never asks; a ×10 slip asks and says the distance', async () => {
    expect((await checkRateJump(c(), { code: 'EUR', day: '2021-05-02', rate: '1.1' })).needsConfirm).toBe(false);
    expect((await checkRateJump(c(), { code: 'JOD', day: '2021-05-02', rate: '1.42' })).needsConfirm).toBe(false);
    const j = await checkRateJump(c(), { code: 'JOD', day: '2021-05-02', rate: '14.1' });
    expect(j.needsConfirm).toBe(true);
    expect(j.sentence).toContain('900%');
    expect(j.sentence).toContain('1.41');
  });

  it('the day’s own typed rate being replaced is not «the last»; the limit is a setting and 0 turns the question off', async () => {
    expect((await checkRateJump(c(), { code: 'JOD', day: '2021-05-01', rate: '14.1' })).needsConfirm).toBe(false);
    await setSetting(c(), 'rates.confirmJumpPercent', 0, null);
    expect((await checkRateJump(c(), { code: 'JOD', day: '2021-05-02', rate: '14.1' })).needsConfirm).toBe(false);
  });
});
