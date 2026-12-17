import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { defaultUnitId } from '@/core/items/items';
import { hasDb, makeDb } from '../helpers/tempdb';

vi.stubEnv('ENCRYPTION_KEY', 'ab'.repeat(32));

/** The purchase drafts screen reads the table the PURCHASE_DRAFT proposal writes; closing one by a receipt is what the receive action's update does. */
describe.runIf(hasDb)('purchase drafts (real Postgres)', () => {
  let h: NonNullable<Awaited<ReturnType<typeof makeDb>>>;
  const c = () => h.client;
  beforeAll(async () => {
    h = (await makeDb())!;
    const country = (await c().country.create({ data: { code: 'XD', name: 'بلد', currencyCode: 'USD', minorUnit: 2, timezone: 'UTC' } })).id;
    await c().warehouse.create({ data: { id: 'pd-w', countryId: country, name: 'مخزن' } });
    await c().item.create({ data: { id: 'pd-i', sku: 'PD-I', name: 'صنف', kind: 'MATERIAL', sourcing: 'READY', unitId: await defaultUnitId(c()) } });
    await c().purchaseDraft.create({ data: { number: 'PD-1', itemId: 'pd-i', warehouseId: 'pd-w', qty: '12.500' } });
  }, 60_000);
  afterAll(async () => h?.drop());

  it('a receipt of another item or warehouse never closes the draft; the same item and warehouse does, once', async () => {
    const d = await c().purchaseDraft.findFirstOrThrow();
    const close = (itemId: string, warehouseId: string) => c().purchaseDraft.updateMany({ where: { id: d.id, status: 'DRAFT', itemId, warehouseId }, data: { status: 'RECEIVED' } });
    expect((await close('other', 'pd-w')).count).toBe(0);
    expect((await close('pd-i', 'other')).count).toBe(0);
    expect((await close('pd-i', 'pd-w')).count).toBe(1);
    expect((await close('pd-i', 'pd-w')).count).toBe(0);
    expect((await c().purchaseDraft.findUniqueOrThrow({ where: { id: d.id } })).status).toBe('RECEIVED');
  });
});
