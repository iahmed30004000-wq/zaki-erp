import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createFakeOms } from '../../tools/fake-oms/oms';
import { OMS } from '@/core/links/contract';
import { registerLinkHandlers, upsertStore } from '@/core/links/handlers';
import { pullRegistry } from '@/core/links/pull';
import { saveLink } from '@/core/links/state';
import { removeStoreFromList } from '@/core/links/store-remove';
import { StoreError } from '@/core/links/stores';
import { levelChoices } from '@/core/analytics/scope';
import { setWalletStores } from '@/core/wallets/wallets';
import { listStoreLinks, setStoreWarehouses } from '@/core/expenses/store-links';
import { loadTree } from '@/core/expenses/tree';
import { hasDb, makeDb } from '../helpers/tempdb';

const hold = vi.hoisted(() => ({ client: null as unknown }));
vi.mock('@/core/db', () => ({ db: new Proxy({}, { get: (_t, p) => (hold.client as Record<string | symbol, unknown>)[p] }) }));
vi.mock('next/server', () => ({ after: (fn: () => unknown) => void fn() }));
vi.stubEnv('ENCRYPTION_KEY', 'ab'.repeat(32));

/**
 * A STORE GONE FROM THE ORDER SYSTEM IS MARKED GONE, AND THE OWNER CAN TAKE ONE OFF THE LIST (S26d).
 * The ERP's copy of the stores never dropped one: a store deleted in the order system stayed in every list and choice. Now the registry read marks it
 * (kept in history, warehouse links removed, out of every list and choice); a store that comes back is cleared; a broken (empty) answer is not believed;
 * and «احذف من القائمة» asks the order system again and is refused, with the reason, while it still has the store.
 */
const KEY = 'test-fake-oms-key-ABCD1234';
const SIGNING = 'test-fake-oms-signing-WXYZ9876';
const T0 = new Date(Math.floor(Date.now() / 60_000) * 60_000);

describe.runIf(hasDb)('a store gone from the registry (real Postgres, stand-in order system)', () => {
  let h: NonNullable<Awaited<ReturnType<typeof makeDb>>>;
  const c = () => h.client;
  const fake = createFakeOms({ key: KEY, now: () => T0 });
  /** The stand-in's registry answer, with some stores hidden (as if deleted in the order system) or all of them (a broken answer). */
  const hidden = new Set<string>();
  let hideAll = false;
  let down = false;
  const fetcher = (async (input: RequestInfo | URL, init?: RequestInit) => {
    if (down) throw new Error('offline');
    const r = await fake.fetch(input, init);
    if (!String(input).includes('erp/registry')) return r;
    const body = (await r.json()) as { data: { stores: { id: string }[] } };
    body.data.stores = hideAll ? [] : body.data.stores.filter((s) => !hidden.has(s.id));
    return new Response(JSON.stringify(body), { status: r.status, headers: r.headers });
  }) as typeof fetch;
  let ids: string[] = [];

  beforeAll(async () => {
    h = (await makeDb())!;
    hold.client = h.client;
    registerLinkHandlers();
    await saveLink(c(), OMS, { url: 'http://127.0.0.1:4010', key: KEY, signing: SIGNING, enabled: true }, null);
    await pullRegistry(c(), { fetcher, now: T0 });
    ids = (await c().storeMirror.findMany({ where: { isTest: false }, orderBy: { id: 'asc' } })).map((s) => s.id);
    const country = await c().country.create({ data: { code: 'XG', name: 'بلد الاختبار', currencyCode: 'USD', minorUnit: 2, timezone: 'UTC' } });
    for (const w of ['wg-1', 'wg-2']) await c().warehouse.create({ data: { id: w, countryId: country.id, name: `مخزن ${w}` } });
    for (const id of ids) await setStoreWarehouses(c(), id, ['wg-1', 'wg-2'], null);
  }, 60_000);
  afterAll(async () => h?.drop());

  const live = async () => (await listStoreLinks(c())).filter((r) => ids.includes(r.storeId)).map((r) => r.storeId);

  it('the sample has stores; each is listed with its links', async () => {
    expect(ids.length).toBeGreaterThanOrEqual(2);
    expect((await live()).sort()).toEqual(ids);
  });

  it('a store the order system no longer lists is marked gone: kept in history, out of every list and choice, audited; its links are kept (a wrong answer is fully undone); the others stay', async () => {
    const gone = ids[0]!;
    hidden.add(gone);
    expect(await pullRegistry(c(), { fetcher, now: T0 })).toMatchObject({ status: 'OK' });
    const row = await c().storeMirror.findUniqueOrThrow({ where: { id: gone } });
    expect(row.goneAt).not.toBeNull(); // still there, for history
    expect(await c().storeWarehouseLink.count({ where: { storeId: gone } })).toBe(2);
    expect(await live()).toEqual(ids.slice(1));
    const tree = await loadTree(c());
    expect(Object.values(tree.storesOfWarehouse).flat().map((s) => s.id)).not.toContain(gone);
    expect(Object.values(await levelChoices(c())).flat().map((s) => s.id)).not.toContain(gone);
    expect(await c().auditLog.count({ where: { action: 'store.gone', entityId: gone } })).toBe(1);
    // a stale form cannot link it again
    await expect(setStoreWarehouses(c(), gone, ['wg-1'], null)).rejects.toThrow('المتجر مو موجود');
    // reading again changes nothing (no second mark, no second audit row)
    await pullRegistry(c(), { fetcher, now: T0 });
    expect(await c().auditLog.count({ where: { action: 'store.gone', entityId: gone } })).toBe(1);
  });

  it('a late or replayed «store.changed» event does not bring a gone store back; only the registry read does', async () => {
    const gone = ids[0]!;
    // what the `store.changed` handler does with the event
    await c().$transaction((tx) => upsertStore(tx, OMS, { id: gone, name: 'اسم قديم', country_id: null, currency: 'XAA', is_test: false, status: 'ACTIVE' }, false));
    expect((await c().storeMirror.findUniqueOrThrow({ where: { id: gone } })).goneAt).not.toBeNull();
  });

  it('a wallet may keep a link to a gone store but cannot take a new one', async () => {
    const [gone, other] = [ids[0]!, ids[1]!];
    const country = await c().country.findFirstOrThrow({ where: { code: 'XG' } });
    const w = await c().wallet.create({ data: { id: 'wal-g', name: 'محفظة', currencyCode: 'USD', kind: 'BANK', countryId: country.id } });
    await c().walletStoreLink.create({ data: { walletId: w.id, storeId: gone } });
    await setWalletStores(c(), w.id, [gone, other], null); // keeps the old link, adds a live store
    expect((await c().walletStoreLink.findMany({ where: { walletId: w.id } })).map((l) => l.storeId).sort()).toEqual([gone, other].sort());
    await c().walletStoreLink.deleteMany({ where: { walletId: w.id, storeId: gone } });
    await expect(setWalletStores(c(), w.id, [gone], null)).rejects.toThrow('مو موجود');
  });

  it('a store that comes back is on the lists again, with its links as they were', async () => {
    hidden.clear();
    await pullRegistry(c(), { fetcher, now: T0 });
    expect((await c().storeMirror.findUniqueOrThrow({ where: { id: ids[0]! } })).goneAt).toBeNull();
    const row = (await listStoreLinks(c())).find((r) => r.storeId === ids[0]!)!;
    expect(row.links.map((l) => l.warehouseId)).toEqual(['wg-1', 'wg-2']);
  });

  it('a broken answer that lists no store at all is not believed: nothing is marked gone', async () => {
    hideAll = true;
    await pullRegistry(c(), { fetcher, now: T0 });
    hideAll = false;
    expect(await c().storeMirror.count({ where: { goneAt: { not: null } } })).toBe(0);
  });

  it('«احذف من القائمة» is refused, with the reason, while the order system still has the store — and when it cannot be asked', async () => {
    const id = ids[1]!;
    await expect(removeStoreFromList(c(), id, 'u1', { fetcher, now: T0 })).rejects.toMatchObject({ code: 'STILL_THERE' });
    expect((await c().storeMirror.findUniqueOrThrow({ where: { id } })).goneAt).toBeNull();
    down = true;
    await expect(removeStoreFromList(c(), id, 'u1', { fetcher, now: T0 })).rejects.toMatchObject({ code: 'CANNOT_CHECK' });
    down = false;
    expect((await c().storeMirror.findUniqueOrThrow({ where: { id } })).goneAt).toBeNull();
    expect(await c().storeWarehouseLink.count({ where: { storeId: id } })).toBe(2);
  });

  it('once the order system no longer has it, «احذف من القائمة» takes it off: history kept, links gone; a second press says it is not there', async () => {
    const id = ids[1]!;
    hidden.add(id);
    await removeStoreFromList(c(), id, 'u1', { fetcher, now: T0 });
    expect((await c().storeMirror.findUniqueOrThrow({ where: { id } })).goneAt).not.toBeNull();
    expect(await c().storeWarehouseLink.count({ where: { storeId: id } })).toBe(0);
    expect((await live()).includes(id)).toBe(false);
    // written down with who pressed
    expect(await c().auditLog.findFirst({ where: { action: 'store.removed_by_hand', entityId: id, userId: 'u1' } })).not.toBeNull();
    await expect(removeStoreFromList(c(), id, 'u1', { fetcher, now: T0 })).rejects.toBeInstanceOf(StoreError);
  });
});
