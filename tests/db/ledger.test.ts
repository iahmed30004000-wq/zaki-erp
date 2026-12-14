import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { post, type EntryInput } from '@/core/ledger/post';
import { reverse } from '@/core/ledger/reverse';
import { ledgerIsBalanced, sumLines, walletBalance } from '@/core/ledger/balance';
import { LedgerError } from '@/core/ledger/errors';
import { setManualRate } from '@/core/rates/rates';
import { hasDb, makeDb } from '../helpers/tempdb';

vi.stubEnv('ENCRYPTION_KEY', 'ab'.repeat(32));

const DAY = '2026-12-10';

describe.runIf(hasDb)('the ledger (real Postgres)', () => {
  let h: NonNullable<Awaited<ReturnType<typeof makeDb>>>;
  beforeAll(async () => {
    h = (await makeDb())!;
    await setManualRate(h.client, { day: DAY, code: 'JOD', rate: '1.41', userId: null });
  }, 60_000);
  afterAll(async () => h?.drop());

  const run = (e: EntryInput) => h.client.$transaction((t) => post(t, { ...e, allowUnrated: false }));
  const sample = (key: string, over: Partial<EntryInput> = {}): EntryInput => ({
    key,
    occurredOn: DAY,
    docType: 'TEST',
    docId: key,
    lines: [
      { account: 'WALLET', amount: '100.000', currencyCode: 'JOD', walletId: 'w1' },
      { account: 'EQUITY_OPENING', amount: '-100.000', currencyCode: 'JOD' },
    ],
    ...over,
  });

  it('acceptance: 100 JOD at 1.41 is 141.000000 in the base currency, and the entry balances', async () => {
    const { entry, replayed } = await run(sample('accept-1'));
    expect(replayed).toBe(false);
    expect(entry.lines.map((l) => [l.account, l.amount.toString(), l.rate.toString(), l.amountBase.toString()])).toEqual([
      ['WALLET', '100', '1.41', '141'],
      ['EQUITY_OPENING', '-100', '1.41', '-141'],
    ]);
    const raw = await h.client.$queryRaw<{ base: string }[]>`SELECT "amountBase"::text AS base FROM journal_line WHERE "entryId" = ${entry.id} ORDER BY pos`;
    expect(raw.map((r) => r.base)).toEqual(['141.000000', '-141.000000']);
  });

  it('an unbalanced entry is refused, and nothing is written', async () => {
    const before = await h.client.journalEntry.count();
    const bad = sample('unbalanced', { lines: [
      { account: 'WALLET', amount: '100.000', currencyCode: 'JOD' },
      { account: 'EQUITY_OPENING', amount: '-100.001', currencyCode: 'JOD' },
    ] });
    await expect(run(bad)).rejects.toMatchObject({ code: 'UNBALANCED' });
    expect(await h.client.journalEntry.count()).toBe(before);
  });

  it('two currencies balance only through an explicit FX_DIFF line — the function never invents one', async () => {
    // 10 JOD = 14.100000 USD base; the wallet in USD receives 14.099 → 0.001 USD difference
    const lines: EntryInput['lines'] = [
      { account: 'WALLET', amount: '14.099', currencyCode: 'USD', walletId: 'w-usd' },
      { account: 'WALLET', amount: '-10.000', currencyCode: 'JOD', walletId: 'w1' },
    ];
    await expect(run(sample('fx-1', { lines }))).rejects.toMatchObject({ code: 'UNBALANCED', detail: { difference: '-0.001000' } });
    const { entry } = await run(sample('fx-2', { lines: [...lines, { account: 'FX_DIFF', amount: '0.001', currencyCode: 'USD', walletId: 'w-usd' }] }));
    expect(entry.lines).toHaveLength(3);
  });

  it('replaying a key returns the same entry and writes nothing', async () => {
    const first = await run(sample('replay-1'));
    const count = await h.client.journalEntry.count();
    const again = await run(sample('replay-1', { memo: 'different words, same event' }));
    expect(again.replayed).toBe(true);
    expect(again.entry.id).toBe(first.entry.id);
    expect(await h.client.journalEntry.count()).toBe(count);
  });

  it('two posts of one key at the same moment make one entry', async () => {
    const [a, b] = await Promise.all([run(sample('race-1')), run(sample('race-1'))]);
    expect(a.entry.id).toBe(b.entry.id);
    expect([a.replayed, b.replayed].sort()).toEqual([false, true]);
  });

  it('a day without a rate is refused, naming the day and the currency', async () => {
    const e = await run(sample('no-rate', { occurredOn: '2026-12-09' })).catch((x) => x);
    expect(e).toBeInstanceOf(LedgerError);
    expect(e.code).toBe('RATE_REQUIRED');
    expect(e.detail).toEqual({ day: '2026-12-09', currency: 'JOD' });
    expect(e.message).toContain('JOD');
    expect(e.message).toContain('2026-12-09');
  });

  it('a rate typed by the caller is used as it is, and the base currency is always 1', async () => {
    const { entry } = await run(sample('typed', { occurredOn: '2026-12-01', lines: [
      { account: 'WALLET', amount: '10.000', currencyCode: 'JOD', rate: '1.5' },
      { account: 'EQUITY_OPENING', amount: '-15.000', currencyCode: 'USD' },
    ] }));
    expect(entry.lines[0].amountBase.toString()).toBe('15');
    await expect(run(sample('typed-base', { lines: [
      { account: 'WALLET', amount: '10.000', currencyCode: 'USD', rate: '1.2' },
      { account: 'EQUITY_OPENING', amount: '-12.000', currencyCode: 'USD', rate: '1.2' },
    ] }))).rejects.toMatchObject({ code: 'BAD_RATE' });
  });

  it('refuses a wrong account, a zero line, a fourth decimal place, a single line', async () => {
    const cases: [string, Partial<EntryInput>, string][] = [
      ['acct', { lines: [{ account: 'NOPE' as never, amount: '1', currencyCode: 'USD' }, { account: 'WALLET', amount: '-1', currencyCode: 'USD' }] }, 'BAD_ACCOUNT'],
      ['zero', { lines: [{ account: 'WALLET', amount: '0', currencyCode: 'USD' }, { account: 'COGS', amount: '0', currencyCode: 'USD' }] }, 'BAD_AMOUNT'],
      ['places', { lines: [{ account: 'WALLET', amount: '1.0001', currencyCode: 'USD' }, { account: 'COGS', amount: '-1.0001', currencyCode: 'USD' }] }, 'BAD_AMOUNT'],
      ['float', { lines: [{ account: 'WALLET', amount: 1.5 as never, currencyCode: 'USD' }, { account: 'COGS', amount: '-1.5', currencyCode: 'USD' }] }, 'BAD_AMOUNT'],
      ['single', { lines: [{ account: 'WALLET', amount: '1', currencyCode: 'USD' }] }, 'BAD_ENTRY'],
    ];
    for (const [k, over, code] of cases) await expect(run(sample(`bad-${k}`, over)), k).rejects.toMatchObject({ code });
  });

  it('a posted line keeps its rate after the day’s rate changes', async () => {
    const { entry } = await run(sample('frozen-1'));
    await setManualRate(h.client, { day: DAY, code: 'JOD', rate: '1.50', userId: null });
    const line = await h.client.journalLine.findFirstOrThrow({ where: { entryId: entry.id, account: 'WALLET' } });
    expect(line.rate!.toString()).toBe('1.41');
    expect(line.amountBase!.toString()).toBe('141');
    // a NEW entry that day takes the new rate
    const later = await run(sample('frozen-2'));
    expect(later.entry.lines[0].rate.toString()).toBe('1.5');
    await setManualRate(h.client, { day: DAY, code: 'JOD', rate: '1.41', userId: null }); // back for the other tests
  });

  it('reversal nets to zero, points at the original, and is the same one if asked twice', async () => {
    const { entry } = await run(sample('rev-1'));
    await setManualRate(h.client, { day: DAY, code: 'JOD', rate: '1.70', userId: null }); // the rate moved since — the mirror must not care
    const r1 = await h.client.$transaction((t) => reverse(t, entry.id, 'سجلناه بالغلط'));
    expect(r1.replayed).toBe(false);
    expect(r1.entry.reversalOfId).toBe(entry.id);
    expect(r1.entry.memo).toBe('سجلناه بالغلط');
    const net = await h.client.journalLine.aggregate({ where: { entryId: { in: [entry.id, r1.entry.id] }, account: 'WALLET' }, _sum: { amount: true, amountBase: true } });
    expect(net._sum.amount!.toString()).toBe('0');
    expect(net._sum.amountBase!.toString()).toBe('0');
    const r2 = await h.client.$transaction((t) => reverse(t, entry.id, 'again'));
    expect(r2.replayed).toBe(true);
    expect(r2.entry.id).toBe(r1.entry.id);
    await setManualRate(h.client, { day: DAY, code: 'JOD', rate: '1.41', userId: null });
  });

  it('a reversal cannot itself be reversed, an unknown id and an empty reason are refused', async () => {
    const { entry } = await run(sample('rev-2'));
    const r = await h.client.$transaction((t) => reverse(t, entry.id, 'x'));
    await expect(h.client.$transaction((t) => reverse(t, r.entry.id, 'y'))).rejects.toMatchObject({ code: 'CANNOT_REVERSE_A_REVERSAL' });
    await expect(h.client.$transaction((t) => reverse(t, 'nope', 'y'))).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await expect(h.client.$transaction((t) => reverse(t, entry.id, '  '))).rejects.toMatchObject({ code: 'BAD_ENTRY' });
  });

  it('the database itself refuses to change or delete an entry or a line', async () => {
    const e = await h.client.journalEntry.findFirstOrThrow();
    await expect(h.client.journalEntry.update({ where: { id: e.id }, data: { memo: 'edited' } })).rejects.toThrow(/append-only/);
    await expect(h.client.journalEntry.delete({ where: { id: e.id } })).rejects.toThrow();
    const l = await h.client.journalLine.findFirstOrThrow();
    await expect(h.client.journalLine.update({ where: { id: l.id }, data: { amount: '1' } })).rejects.toThrow(/append-only/);
    await expect(h.client.journalLine.deleteMany()).rejects.toThrow(/append-only/);
  });

  it('the database also refuses a line that unbalances an entry, even past the code', async () => {
    const e = await h.client.journalEntry.findFirstOrThrow();
    await expect(
      h.client.journalLine.create({ data: { entryId: e.id, pos: 99, account: 'WALLET', amount: '1', currencyCode: 'USD', rate: '1', amountBase: '1' } })
    ).rejects.toThrow(/does not balance/);
  });

  it('balances are sums of lines; the whole ledger adds up to zero', async () => {
    expect(await walletBalance(h.client, 'w1')).toEqual({ JOD: expect.stringMatching(/^-?\d+\.\d{3}$/) });
    const s = await sumLines(h.client, { account: 'WALLET', walletId: 'w1', currencyCode: 'JOD', upTo: '2026-12-01' });
    expect(s.amount.toString()).toBe('0'); // nothing posted to w1 on or before 1 December (the typed-rate entry has no wallet)
    expect((await ledgerIsBalanced(h.client)).ok).toBe(true);
    expect((await ledgerIsBalanced(h.client)).sumBase).toBe('0.000000');
  });
});
