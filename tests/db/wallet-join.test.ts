import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { todayOf } from '@/core/rates/rates';
import { recordMovement } from '@/core/wallets/movements';
import { createWallet, joinWallets, listWallets } from '@/core/wallets/wallets';
import { hasDb, makeDb } from '../helpers/tempdb';

vi.stubEnv('ENCRYPTION_KEY', 'ab'.repeat(32));

/** Owner, 2/1/2027: one bank account works for several countries; two wallets that are one real account become one. */
describe.runIf(hasDb)('one account, several countries; joining two wallets (real Postgres)', () => {
  let h: NonNullable<Awaited<ReturnType<typeof makeDb>>>;
  let today = '', a = '', b = '', eur = '', home = '', other = '';
  const c = () => h.client;
  const user = 'u-join';

  beforeAll(async () => {
    h = (await makeDb())!;
    today = await todayOf(c());
    home = (await c().country.create({ data: { code: 'XH', name: 'بلد البيت', currencyCode: 'USD', minorUnit: 2, timezone: 'UTC' } })).id;
    other = (await c().country.create({ data: { code: 'XO', name: 'بلد تاني', currencyCode: 'USD', minorUnit: 2, timezone: 'UTC' } })).id;
    await c().storeMirror.create({ data: { id: 'st-h', source: 'OMS', name: 'متجر البيت', countryId: home, currencyCode: 'USD', status: 'ACTIVE' } });
    await c().storeMirror.create({ data: { id: 'st-o', source: 'OMS', name: 'متجر تاني', countryId: other, currencyCode: 'USD', status: 'ACTIVE' } });
    a = (await createWallet(c(), { name: 'حساب البنك', currencyCode: 'USD', kind: 'BANK', countryId: home, storeIds: ['st-h', 'st-o'] }, user)).id;
    b = (await createWallet(c(), { name: 'نفس الحساب مكرر', currencyCode: 'USD', kind: 'BANK', countryId: other, storeIds: ['st-o'] }, user)).id;
    eur = (await createWallet(c(), { name: 'يورو', currencyCode: 'EUR', kind: 'BANK', countryId: home, storeIds: [] }, user)).id;
  }, 60_000);
  afterAll(async () => h?.drop());

  it('a wallet of two countries is listed once, its balance split by the country its movements carry', async () => {
    await recordMovement(c(), { walletId: a, type: 'OTHER_IN', amount: '100', day: today, storeId: 'st-h' }, user);
    await recordMovement(c(), { walletId: a, type: 'OTHER_IN', amount: '40', day: today, storeId: 'st-o' }, user);
    const rows = await listWallets(c(), {});
    expect(rows.filter((r) => r.id === a)).toHaveLength(1);
    const row = rows.find((r) => r.id === a)!;
    expect(row.balance).toBe('140.000');
    expect(row.countries.map((x) => [x.name, x.balance])).toEqual([['بلد البيت', '100.000'], ['بلد تاني', '40.000']]);
  });

  it('joining: refused with a balance, with another currency, into itself; with zero the stores move and it stops; history stays', async () => {
    await recordMovement(c(), { walletId: b, type: 'OTHER_IN', amount: '5', day: today }, user);
    await expect(joinWallets(c(), { fromId: b, intoId: a }, user)).rejects.toThrow('حوّلها');
    await expect(joinWallets(c(), { fromId: b, intoId: eur }, user)).rejects.toThrow('عملة وحدة');
    await expect(joinWallets(c(), { fromId: a, intoId: a }, user)).rejects.toThrow('تانية');
    const empty = (await createWallet(c(), { name: 'مكرر فاضي', currencyCode: 'USD', kind: 'CASH', countryId: other, storeIds: ['st-o', 'st-h'] }, user)).id;
    const lines0 = await c().journalLine.count({ where: { walletId: { in: [a, empty] } } });
    await joinWallets(c(), { fromId: empty, intoId: a }, user);
    const gone = await c().wallet.findUniqueOrThrow({ where: { id: empty }, include: { stores: true } });
    expect([gone.isActive, gone.stores.length]).toEqual([false, 0]);
    const into = await c().wallet.findUniqueOrThrow({ where: { id: a }, include: { stores: true } });
    expect(into.stores.map((s) => s.storeId).sort()).toEqual(['st-h', 'st-o']);
    expect(await c().journalLine.count({ where: { walletId: { in: [a, empty] } } })).toBe(lines0);
    expect(await c().auditLog.count({ where: { action: 'wallet.join', entityId: empty } })).toBe(1);
  });
});
