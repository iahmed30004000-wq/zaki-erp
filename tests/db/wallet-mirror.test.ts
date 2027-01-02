import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { enqueueFullMirror } from '@/core/links/mirror';
import { joinWallets, setWalletActive, setWalletStores, updateWallet, createWallet } from '@/core/wallets/wallets';
import { hasDb, makeDb } from '../helpers/tempdb';

vi.stubEnv('ENCRYPTION_KEY', 'ab'.repeat(32));

/** The wallets the order system shows for each store are told to it, in the shape its mirror door takes (`contracts/oms-erp.v1`). */
describe.runIf(hasDb)('the wallets and expense types go to the order system through the mirror (real Postgres)', () => {
  let h: NonNullable<Awaited<ReturnType<typeof makeDb>>>;
  let jo = '';
  const c = () => h.client;
  const sent = async () => (await c().outbox.findMany({ where: { orderingKey: { in: ['mirror', 'mirror:wallets'] } }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] })).map((r) => r.body as Record<string, unknown>);

  beforeAll(async () => {
    h = (await makeDb())!;
    jo = (await c().country.create({ data: { code: 'XM', name: 'بلد المرآة', currencyCode: 'JOD', minorUnit: 3, timezone: 'UTC' } })).id;
    await c().storeMirror.createMany({ data: [
      { id: 'sm-a', source: 'OMS', name: 'متجر أ', countryId: jo, currencyCode: 'JOD', status: 'ACTIVE' },
      { id: 'sm-b', source: 'OMS', name: 'متجر ب', countryId: jo, currencyCode: 'JOD', status: 'ACTIVE' },
    ] });
  }, 60_000);
  afterAll(async () => h?.drop());

  it('with the link off nothing is queued; with it on, every change of a wallet queues one call with its whole store list', async () => {
    const off = await createWallet(c(), { name: 'محفظة أولى', currencyCode: 'JOD', kind: 'BANK', countryId: jo, storeIds: ['sm-a'] }, null);
    expect(await sent()).toHaveLength(0);
    await c().systemLink.update({ where: { code: 'OMS' }, data: { enabled: true } });
    const w = await createWallet(c(), { name: 'محفظة ثانية', currencyCode: 'JOD', kind: 'BANK', countryId: jo, storeIds: ['sm-a', 'sm-b'] }, null);
    await updateWallet(c(), w.id, { name: 'محفظة ثانية معدّلة' }, null);
    await setWalletStores(c(), w.id, ['sm-b'], null);
    await setWalletActive(c(), w.id, false, null);
    const calls = await sent();
    expect(calls).toHaveLength(4);
    expect(calls[0]).toEqual({ wallets: [{ id: w.id, name: 'محفظة ثانية', currency: 'JOD', kind: 'BANK', country_id: jo, store_ids: ['sm-a', 'sm-b'], is_active: true }] });
    expect((calls[2] as { wallets: { store_ids: string[] }[] }).wallets[0]!.store_ids).toEqual(['sm-b']);
    expect((calls[3] as { wallets: { is_active: boolean }[] }).wallets[0]!.is_active).toBe(false);
    expect(off.id).not.toBe(w.id);
  });

  it('a wallet in a currency that is not its country’s goes with no country (the order system refuses the other), and the full mirror carries wallets and expense types', async () => {
    await createWallet(c(), { name: 'دولار بالأردن', currencyCode: 'USD', kind: 'BANK', countryId: jo, storeIds: ['sm-a'] }, null);
    const last = (await sent()).at(-1) as { wallets: { currency: string; country_id: string | null }[] };
    expect(last.wallets[0]).toMatchObject({ currency: 'USD', country_id: null });
    await c().expenseType.create({ data: { name: 'نوع للمرآة', group: 'عام', defaultLevel: 'STORE', defaultSplit: 'EQUAL' } });
    await c().storeMirror.update({ where: { id: 'sm-b' }, data: { goneAt: new Date() } });
    expect(await enqueueFullMirror(c())).toBeGreaterThanOrEqual(4);
    const full = (await sent()).at(-1) as { wallets: unknown[]; expense_types: { name: string; group: string; is_active: boolean }[] };
    expect(full.wallets).toHaveLength(3);
    expect(full.expense_types.some((t) => t.name === 'نوع للمرآة' && t.group === 'عام' && t.is_active)).toBe(true);
  });

  it('a store the order system no longer has is left out of the wallet’s store list, and wallets ride their own ordering key', async () => {
    const rows = await c().outbox.findMany({ where: { orderingKey: 'mirror:wallets' }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] });
    const full = rows.at(-1)!.body as { wallets: { store_ids: string[] }[] };
    expect(full.wallets.every((w) => !w.store_ids.includes('sm-b'))).toBe(true);
    expect(full.wallets.some((w) => w.store_ids.includes('sm-a'))).toBe(true);
  });

  it('after «ضمّها لمحفظة تانية» the order system is told, in order: the wallet kept with the stores it gained, then the joined one stopped with no store', async () => {
    await c().storeMirror.update({ where: { id: 'sm-b' }, data: { goneAt: null } });
    const kept = await createWallet(c(), { name: 'الحساب الأصلي', currencyCode: 'JOD', kind: 'BANK', countryId: jo, storeIds: ['sm-a'] }, null);
    const twin = await createWallet(c(), { name: 'نفس الحساب', currencyCode: 'JOD', kind: 'BANK', countryId: jo, storeIds: ['sm-b'] }, null);
    const before = (await sent()).length;
    await joinWallets(c(), { fromId: twin.id, intoId: kept.id }, null);
    const calls = (await sent()).slice(before) as { wallets: { id: string; store_ids: string[]; is_active: boolean }[] }[];
    expect(calls).toHaveLength(2);
    expect(calls[0]!.wallets).toEqual([expect.objectContaining({ id: kept.id, store_ids: ['sm-a', 'sm-b'], is_active: true })]);
    expect(calls[1]!.wallets).toEqual([expect.objectContaining({ id: twin.id, store_ids: [], is_active: false })]);
    const rows = await c().outbox.findMany({ where: { orderingKey: 'mirror:wallets' }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] });
    expect(rows.slice(-2).every((r) => r.orderingKey === 'mirror:wallets')).toBe(true);
  });
});
