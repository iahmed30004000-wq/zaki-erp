import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createExpense } from '@/core/expenses/expenses';
import { setStoreWarehouses } from '@/core/expenses/store-links';
import { defaultUnitId } from '@/core/items/items';
import { todayOf } from '@/core/rates/rates';
import { createWallet } from '@/core/wallets/wallets';
import { hasDb, makeDb } from '../helpers/tempdb';

vi.stubEnv('ENCRYPTION_KEY', 'ab'.repeat(32));

/** Migration 0025: the same share of the same expense cannot be written twice, whoever writes it. */
describe.runIf(hasDb)('expense_allocation has one row per expense, level, node and parent (real Postgres)', () => {
  let h: NonNullable<Awaited<ReturnType<typeof makeDb>>>;
  const c = () => h.client;
  const row = (over: Record<string, unknown> = {}) => ({ expenseId: 'e1', month: '2026-12', level: 'STORE', nodeId: 'n1', parentId: null, amountBase: '1', method: 'EQUAL', ...over });
  beforeAll(async () => { h = (await makeDb())!; }, 60_000);
  afterAll(async () => h?.drop());

  it('refuses an exact repeat (also a root row with no parent), allows another parent, node or level', async () => {
    await c().expenseAllocation.create({ data: row() as never });
    await expect(c().expenseAllocation.create({ data: row() as never })).rejects.toThrow();
    await c().expenseAllocation.create({ data: row({ parentId: 'p1' }) as never });
    await expect(c().expenseAllocation.create({ data: row({ parentId: 'p1' }) as never })).rejects.toThrow();
    await c().expenseAllocation.create({ data: row({ nodeId: 'n2' }) as never });
    await c().expenseAllocation.create({ data: row({ level: 'WAREHOUSE' }) as never });
  });

  it('leaves ITEM rows free: a store reached through two warehouses gets its item rows once per path', async () => {
    const item = row({ level: 'ITEM', nodeId: 'i1', parentId: 'store1' });
    await c().expenseAllocation.create({ data: item as never });
    await c().expenseAllocation.create({ data: item as never });
  });

  it('a store linked to two warehouses with an item still takes a general expense, and its item rows add up to the amount', async () => {
    const user = 'u';
    const country = (await c().country.create({ data: { code: 'XU', name: 'بلد', currencyCode: 'USD', minorUnit: 2, timezone: 'UTC' } })).id;
    const w1 = (await c().warehouse.create({ data: { countryId: country, name: 'م1' } })).id;
    const w2 = (await c().warehouse.create({ data: { countryId: country, name: 'م2' } })).id;
    await c().storeMirror.create({ data: { id: 'st-two', source: 'OMS', name: 'متجر', countryId: country, currencyCode: 'USD', status: 'ACTIVE' } });
    await setStoreWarehouses(c(), 'st-two', [w1, w2], user);
    const unitId = await defaultUnitId(c());
    await c().item.create({ data: { id: 'item-two', sku: 'ITEM-TWO', name: 'منتج', kind: 'PRODUCT', sourcing: 'READY', unitId } });
    await c().productLink.create({ data: { itemId: 'item-two', omsProductId: 'p-two', omsStoreId: 'st-two', linkedBy: 'MANUAL' } });
    const wallet = (await createWallet(c(), { name: 'محفظة', currencyCode: 'USD', kind: 'BANK', countryId: country, storeIds: [] }, user)).id;
    const sub = (await c().expenseType.create({ data: { name: 'نوع التفرد', group: 'عام', defaultLevel: 'GENERAL', defaultSplit: 'EQUAL' } })).id;
    const today = await todayOf(c());
    const created = await createExpense(c(), { walletId: wallet, level: 'GENERAL', method: 'EQUAL', day: today, expenseTypeId: sub, amount: '100' } as Parameters<typeof createExpense>[1], user);
    const id = (created as { id?: string }).id ?? (await c().expense.findFirstOrThrow({ where: { expenseTypeId: sub } })).id;
    const items = await c().expenseAllocation.findMany({ where: { expenseId: id, level: 'ITEM' } });
    expect(items.length).toBeGreaterThan(0);
    const total = items.reduce((a, r) => a + Number(r.amountBase), 0);
    expect(total.toFixed(2)).toBe('100.00'); // the country holds this alone
  });
});
