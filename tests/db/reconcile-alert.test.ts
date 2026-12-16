import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { defaultUnitId } from '@/core/items/items';
import { setSetting } from '@/core/settings/settings';
import { reconcileAlert } from '@/core/stock/reconcile-alert';
import { hasDb, makeDb } from '../helpers/tempdb';

vi.stubEnv('ENCRYPTION_KEY', 'ab'.repeat(32));

/** The home alert of the nightly stock reconciliation: off by default, a size the owner sets, and it says what differs, where and the step. */
describe.runIf(hasDb)('the reconciliation alert (real Postgres)', () => {
  let h: NonNullable<Awaited<ReturnType<typeof makeDb>>>;
  let wh = '', runId = '';
  const c = () => h.client;
  beforeAll(async () => {
    h = (await makeDb())!;
    const country = (await c().country.create({ data: { code: 'XR', name: 'بلد', currencyCode: 'USD', minorUnit: 2, timezone: 'UTC' } })).id;
    wh = (await c().warehouse.create({ data: { countryId: country, name: 'مخزن الاختبار' } })).id;
    const unitId = await defaultUnitId(c());
    for (const [id, name] of [['ra-1', 'قماش'], ['ra-2', 'خيط'], ['ra-3', 'زر']] as const) await c().item.create({ data: { id, sku: id.toUpperCase(), name, kind: 'MATERIAL', sourcing: 'READY', unitId } });
    runId = (await c().reconRun.create({ data: { status: 'DIFFS', checked: 9, diffs: 3 } })).id;
    await c().reconDiff.createMany({ data: [
      { runId, warehouseId: wh, itemId: 'ra-1', field: 'onHand', erpValue: '10', omsValue: '4' },
      { runId, warehouseId: wh, itemId: 'ra-2', field: 'shipped', erpValue: '3', omsValue: '3.5' },
      { runId, warehouseId: wh, itemId: 'ra-3', field: 'reserved', erpValue: '0', omsValue: '2', closedAt: new Date(), closedNote: 'مقبول' },
    ] });
  }, 60_000);
  afterAll(async () => h?.drop());

  it('is off by default: no alert even with differences', async () => {
    expect(await reconcileAlert(c())).toBeNull();
  });

  it('on: says the item, the warehouse, both numbers, the difference and the step; closed differences stay out; biggest first', async () => {
    await setSetting(c(), 'reconcile.alertOn', true, null);
    expect((await reconcileAlert(c()))!.count).toBe(1); // the default size is 1: the half-unit difference is below it
    await setSetting(c(), 'reconcile.alertMinQty', 0, null);
    const a = (await reconcileAlert(c()))!;
    expect(a.count).toBe(2);
    expect(a.lines[0]).toBe('قماش · مخزن الاختبار — الموجود: عندنا 10 وعند عدّاد المتجر 4 (الفرق 6)');
    expect(a.lines[1]).toContain('خيط');
    expect(a.lines[1]).toContain('(الفرق -0.5)');
    expect(a.step).toContain('مطابقة المخزون');
  });

  it('the size is a number the owner sets: above it a small difference is silent, 0 says every difference', async () => {
    await setSetting(c(), 'reconcile.alertMinQty', 5, null);
    expect((await reconcileAlert(c()))!.count).toBe(1);
    await setSetting(c(), 'reconcile.alertMinQty', 7, null);
    expect(await reconcileAlert(c())).toBeNull();
    await setSetting(c(), 'reconcile.alertMinQty', 0, null);
    expect((await reconcileAlert(c()))!.count).toBe(2);
  });

  it('a clean or failed last run says nothing', async () => {
    await c().reconRun.create({ data: { at: new Date(Date.now() + 60_000), status: 'CLEAN', checked: 9, diffs: 0 } });
    expect(await reconcileAlert(c())).toBeNull();
    await c().reconRun.create({ data: { at: new Date(Date.now() + 120_000), status: 'FAILED', checked: 0, diffs: 0 } });
    expect(await reconcileAlert(c())).toBeNull();
  });
});
