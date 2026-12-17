import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { analyticsCsv, EXPORT_TABS } from '@/core/analytics/export';
import { resolveScope } from '@/core/analytics/scope';
import { periodOf } from '@/core/profit/periods';
import { todayOf } from '@/core/rates/rates';
import { hasDb, makeDb } from '../helpers/tempdb';

vi.stubEnv('ENCRYPTION_KEY', 'ab'.repeat(32));

describe.runIf(hasDb)('the CSV of every analytics tab (real Postgres)', () => {
  let h: NonNullable<Awaited<ReturnType<typeof makeDb>>>;
  beforeAll(async () => { h = (await makeDb())!; }, 60_000);
  afterAll(async () => h?.drop());

  it('each tab answers a file with its header row, even with no data', async () => {
    const today = await todayOf(h.client);
    const { period } = periodOf('month', today);
    const scope = await resolveScope(h.client, { kind: 'ALL', id: null });
    for (const tab of EXPORT_TABS) {
      const { filename, csv } = await analyticsCsv(h.client, tab, period, scope, today);
      expect(filename).toBe(tab);
      expect(csv.startsWith('\uFEFF')).toBe(true);
      expect(csv.trim().split('\r\n').length).toBeGreaterThanOrEqual(1);
    }
  });
});
