import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * The two-key rule of «رصيد افتتاحي» (owner, 14/12): it writes a journal entry against capital, so the SERVER refuses it unless the person holds BOTH
 * `batches.add_cost` (the price key) and `counts.approve` (the second-hand key) — whatever the form sent — and it refuses BEFORE anything is saved.
 */
const perms = vi.hoisted(() => ({ set: new Set<string>() }));
const touched = vi.hoisted(() => ({ db: 0, receive: 0 }));

vi.mock('next/cache', () => ({ revalidatePath: () => undefined }));
vi.mock('@/core/auth/guard', () => ({ requirePermission: async () => ({ id: 'u1', permissions: perms.set }) }));
vi.mock('@/core/db', () => ({ db: new Proxy({}, { get: () => { touched.db++; throw new Error('the database must not be touched'); } }) }));
vi.mock('@/core/stock/receive', () => ({ receiveBatch: async () => { touched.receive++; return { number: 'B-1' }; }, previewReceipt: async () => ({}) }));
vi.mock('@/core/stock/proof', () => ({ saveProof: async () => { touched.db++; return 'proof-1'; } }));

import { receiveAction } from '@/app/(app)/stock/receive/actions';

const form = (over: Record<string, string> = {}) => {
  const fd = new FormData();
  const base: Record<string, string> = { itemId: 'i', warehouseId: 'w', day: '2026-12-14', qty: '1', lines: '[{"costTypeId":"t","amount":"5","walletId":""}]', opening: '1', proofNote: 'x' };
  for (const [k, v] of Object.entries({ ...base, ...over })) fd.set(k, v);
  fd.set('proof', new File([new Uint8Array([1, 2, 3])], 'p.png', { type: 'image/png' }));
  return fd;
};

describe('the opening receipt is refused on the server without both keys, before anything is saved', () => {
  beforeEach(() => { perms.set = new Set(); touched.db = 0; touched.receive = 0; });

  it.each([
    ['receive only', ['batches.receive']],
    ['receive + price key', ['batches.receive', 'batches.add_cost']],
    ['receive + second-hand key', ['batches.receive', 'counts.approve']],
  ])('%s → refused, no proof saved, no receipt', async (_n, keys) => {
    perms.set = new Set(keys);
    const r = await receiveAction({}, form());
    expect(r.ok).toBeUndefined();
    expect(r.error).toContain('الرصيد الافتتاحي بدو صلاحية');
    expect(touched.receive).toBe(0);
    expect(touched.db).toBe(0);
  });

  it('with both keys it goes through to the receipt', async () => {
    perms.set = new Set(['batches.receive', 'batches.add_cost', 'counts.approve']);
    const r = await receiveAction({}, form());
    expect(r.ok).toBe(true);
    expect(touched.receive).toBe(1);
  });

  it('a normal receipt (opening off) is not touched by the rule', async () => {
    perms.set = new Set(['batches.receive']);
    const r = await receiveAction({}, form({ opening: '' }));
    expect(r.ok).toBe(true);
  });
});
