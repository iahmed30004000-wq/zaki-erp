import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createUserRecord } from '@/core/auth/users';
import { scopeRowsOf, setScope, warehouseScopeOf } from '@/core/auth/scope';
import { createItem } from '@/core/items/items';
import { todayOf } from '@/core/rates/rates';
import { receiveBatch } from '@/core/stock/receive';
import { cancelTransfer } from '@/core/transfers/cancel';
import { createTransfer } from '@/core/transfers/create';
import { receiveTransfer } from '@/core/transfers/receive';
import { sendTransfer } from '@/core/transfers/send';
import { createWallet } from '@/core/wallets/wallets';
import { hasDb, makeDb } from '../helpers/tempdb';

vi.stubEnv('ENCRYPTION_KEY', 'ab'.repeat(32));

/** The keeper's scope: a person with scope rows moves stock only through the warehouses they name (a country row = all its warehouses); a person with none is unchanged. */
describe.runIf(hasDb)('the keeper scope on transfers (real Postgres)', () => {
  let h: NonNullable<Awaited<ReturnType<typeof makeDb>>>;
  let today = '', a = '', b = '', other = '', item = '', keeperA = '', keeperB = '', free = '', countryA = '';
  const c = () => h.client;
  const refuse = async (p: Promise<unknown>, part: string) => {
    const e = await p.then(() => null, (x: unknown) => x as Error);
    expect(e, `expected a refusal containing «${part}»`).not.toBeNull();
    expect(String(e!.message)).toContain(part);
  };
  const mkUser = async (email: string, roleId: string) => createUserRecord(c(), 'system', { name: email, email: `${email}@example.test`, password: 'a-long-test-password-1', roleId });

  beforeAll(async () => {
    h = (await makeDb())!;
    today = await todayOf(c());
    countryA = (await c().country.create({ data: { code: 'XK', name: 'بلد أ', currencyCode: 'USD', minorUnit: 2, timezone: 'UTC' } })).id;
    const countryB = (await c().country.create({ data: { code: 'XJ', name: 'بلد ب', currencyCode: 'USD', minorUnit: 2, timezone: 'UTC' } })).id;
    a = (await c().warehouse.create({ data: { countryId: countryA, name: 'مخزن أ' } })).id;
    b = (await c().warehouse.create({ data: { countryId: countryA, name: 'مخزن ب' } })).id;
    other = (await c().warehouse.create({ data: { countryId: countryB, name: 'مخزن بلد تاني' } })).id;
    const usd = (await createWallet(c(), { name: 'دولار', currencyCode: 'USD', kind: 'BANK', countryId: countryA, storeIds: [] }, 'u')).id;
    const goods = (await c().costType.create({ data: { name: 'بضاعة', sortOrder: 90 } })).id;
    item = (await createItem(c(), { name: 'منتج', kind: 'PRODUCT', sourcing: 'READY' } as never, 'u')).id;
    await receiveBatch(c(), { itemId: item, warehouseId: a, day: today, qty: '100', costLines: [{ costTypeId: goods, amount: '50', walletId: usd }], proofNote: 'فاتورة ورقية' }, 'u');
    const role = (await c().role.create({ data: { name: 'أمين تجريبي' } as never })).id;
    keeperA = await mkUser('keeper-a', role);
    keeperB = await mkUser('keeper-b', role);
    free = await mkUser('free', role);
  }, 60_000);
  afterAll(async () => h?.drop());

  it('nobody with scope rows is limited; a country row means its warehouses; the scope is read back as it was set', async () => {
    expect(await warehouseScopeOf(c(), free)).toBeNull();
    await setScope(c(), keeperA, { countryIds: [], warehouseIds: [a] });
    await setScope(c(), keeperB, { countryIds: [countryA], warehouseIds: [] });
    expect([...(await warehouseScopeOf(c(), keeperA))!]).toEqual([a]);
    expect([...(await warehouseScopeOf(c(), keeperB))!].sort()).toEqual([a, b].sort());
    expect(await scopeRowsOf(c(), keeperA)).toEqual({ countryIds: [], warehouseIds: [a] });
    await expect(setScope(c(), keeperA, { countryIds: ['nope'], warehouseIds: [] })).rejects.toThrow('مو موجود');
    expect(await scopeRowsOf(c(), keeperA)).toEqual({ countryIds: [], warehouseIds: [a] }); // a refused change leaves the scope as it was
  });

  it('sending: only from a warehouse of the keeper; the person with no scope sends from anywhere', async () => {
    await refuse(createTransfer(c(), { fromWarehouseId: other, toWarehouseId: a, lines: [{ itemId: item, qty: '1' }] }, keeperA, { send: false }), 'مو من مخازنك');
    const ok = await createTransfer(c(), { fromWarehouseId: a, toWarehouseId: b, lines: [{ itemId: item, qty: '10' }] }, keeperA, { send: true });
    expect(ok.id).toBeTruthy();
    const draft = await createTransfer(c(), { fromWarehouseId: a, toWarehouseId: b, lines: [{ itemId: item, qty: '5' }] }, free, { send: false });
    await setScope(c(), keeperB, { countryIds: [], warehouseIds: [b] });
    await refuse(sendTransfer(c(), draft.id, keeperB), 'مو من مخازنك'); // B is not the sending side
    await refuse(cancelTransfer(c(), draft.id, keeperB), 'مو من مخازنك');
    await sendTransfer(c(), draft.id, free);
  });

  it('receiving: only into a warehouse of the keeper', async () => {
    const t = await c().transfer.findFirstOrThrow({ where: { status: 'SENT', fromWarehouseId: a }, include: { lines: true } });
    const counts = t.lines.map((l) => ({ lineId: l.id, qty: l.qtySent.toString() }));
    await refuse(receiveTransfer(c(), { transferId: t.id, counts }, keeperA), 'مو من مخازنك'); // A is the sending side, not the receiving one
    await expect(receiveTransfer(c(), { transferId: t.id, counts }, keeperB)).resolves.toBeTruthy(); // B receives
  });
});
