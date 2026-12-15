import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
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
    await c().expenseAllocation.create({ data: row({ level: 'ITEM' }) as never });
  });
});
