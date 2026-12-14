import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { Prisma } from '@prisma/client';
import { post, type EntryInput } from '@/core/ledger/post';
import { reverse } from '@/core/ledger/reverse';
import { ledgerIsBalanced, walletBalance } from '@/core/ledger/balance';
import { LedgerError } from '@/core/ledger/errors';
import { baseOf, isRated, rateOf } from '@/core/ledger/unrated';
import { setManualRate } from '@/core/rates/rates';
import { hasDb, makeDb } from '../helpers/tempdb';

vi.stubEnv('ENCRYPTION_KEY', 'ab'.repeat(32));

/**
 * Fix 1a (14/12): a line may be written WITHOUT a rate (its country's own currency), the entry balancing per currency; a rate typed later rates it ONCE.
 * Old behaviour: a day with no rate refuses the entry (`RATE_REQUIRED`) and every entry balances in the base currency — both unchanged unless the caller says `allowUnrated`.
 * The day used here has a rate for NO currency but the base: JOD is «unrated».
 */
const DAY = '2026-12-14';

describe.runIf(hasDb)('unrated ledger lines (real Postgres)', () => {
  let h: NonNullable<Awaited<ReturnType<typeof makeDb>>>;
  const c = () => h.client;
  // interactive transactions under a loaded parallel run need more than Prisma's 5 s default
  const tx = <T,>(fn: (t: Prisma.TransactionClient) => Promise<T>) => h.client.$transaction(fn, { timeout: 30_000, maxWait: 30_000 });
  beforeAll(async () => { h = (await makeDb())!; }, 60_000);
  afterAll(async () => h?.drop());

  const jod = (key: string, over: Partial<EntryInput> = {}): EntryInput => ({
    key, occurredOn: DAY, docType: 'TEST', docId: key,
    lines: [
      { account: 'WALLET', amount: '100.000', currencyCode: 'JOD', walletId: 'w-jod' },
      { account: 'EQUITY_OPENING', amount: '-100.000', currencyCode: 'JOD' },
    ],
    ...over,
  });
  const refuse = async (p: Promise<unknown>, code: string) => {
    const e = await p.then(() => null, (x: unknown) => x as LedgerError);
    expect(e, `expected ${code}`).not.toBeNull();
    expect((e as LedgerError).code).toBe(code);
  };

  it('OLD behaviour kept: with no rate and no `allowUnrated` the entry is refused, nothing written', async () => {
    await refuse(tx((t) => post(t, jod('old-1'))), 'RATE_REQUIRED');
    expect(await c().journalEntry.count({ where: { key: 'old-1' } })).toBe(0);
  });

  it('NEW: with `allowUnrated` the JOD entry saves with no rate and no base figure — nothing invented, not even a zero', async () => {
    const { entry } = await tx((t) => post(t, { ...jod('new-1'), allowUnrated: true }));
    expect(entry.lines.map((l) => [l.account, l.amount.toString(), l.currencyCode, l.rate, l.amountBase])).toEqual([
      ['WALLET', '100', 'JOD', null, null],
      ['EQUITY_OPENING', '-100', 'JOD', null, null],
    ]);
    expect(entry.lines.every((l) => !isRated(l))).toBe(true);
    expect(() => baseOf(entry.lines[0]!)).toThrow(/سعر صرف/);
    expect(() => rateOf(entry.lines[0]!)).toThrow(/سعر صرف/);
    // the wallet reads in its own currency with no rate; the base-currency sum has nothing to add
    expect(await walletBalance(c(), 'w-jod')).toEqual({ JOD: '100.000' });
    expect((await ledgerIsBalanced(c())).ok).toBe(true);
  });

  it('with `allowUnrated` but a rate that exists, the line is rated as always; a mixed entry balances per currency', async () => {
    await setManualRate(c(), { day: DAY, code: 'SYP', rate: '0.0001', userId: null });
    const { entry } = await tx((t) => post(t, { ...jod('mixed-1', { lines: [
      { account: 'WALLET', amount: '50.000', currencyCode: 'SYP', walletId: 'w-syp' },
      { account: 'EQUITY_OPENING', amount: '-50.000', currencyCode: 'SYP' },
      { account: 'WALLET', amount: '10.000', currencyCode: 'JOD', walletId: 'w-jod' },
      { account: 'EQUITY_OPENING', amount: '-10.000', currencyCode: 'JOD' },
    ] }), allowUnrated: true }));
    expect(entry.lines.map((l) => [l.currencyCode, l.amountBase === null])).toEqual([['SYP', false], ['SYP', false], ['JOD', true], ['JOD', true]]);
  });

  it('an unrated entry that does not balance in its own currency is refused by the code and by the database', async () => {
    await refuse(tx((t) => post(t, { ...jod('bad-1', { lines: [
      { account: 'WALLET', amount: '100.000', currencyCode: 'JOD', walletId: 'w' },
      { account: 'EQUITY_OPENING', amount: '-99.000', currencyCode: 'JOD' },
    ] }), allowUnrated: true })), 'UNBALANCED');
    // a USD line cannot be used to «balance» a JOD line when one of them is unrated
    await refuse(tx((t) => post(t, { ...jod('bad-2', { lines: [
      { account: 'WALLET', amount: '100.000', currencyCode: 'JOD', walletId: 'w' },
      { account: 'EQUITY_OPENING', amount: '-100.000', currencyCode: 'USD' },
    ] }), allowUnrated: true })), 'UNBALANCED');
    // the database repeats it at commit: raw lines that do not add up per currency
    const raw = tx(async (t) => {
      const e = await t.journalEntry.create({ data: { occurredOn: new Date(`${DAY}T00:00:00Z`), docType: 'RAW', docId: 'raw-1', key: 'raw-1' } });
      await t.$executeRaw`INSERT INTO journal_line (id, "entryId", pos, account, amount, "currencyCode", "isCommission") VALUES (gen_random_uuid(), ${e.id}, 0, 'WALLET', 5, 'JOD', false)`;
      await t.$executeRaw`INSERT INTO journal_line (id, "entryId", pos, account, amount, "currencyCode", "isCommission") VALUES (gen_random_uuid(), ${e.id}, 1, 'EQUITY_OPENING', -4, 'JOD', false)`;
    });
    await expect(raw).rejects.toThrow(/does not balance in JOD/);
  });

  it('the rated lines of an entry with an unrated line still add up to zero in the base currency', async () => {
    await refuse(tx((t) => post(t, { ...jod('mixed-bad', { lines: [
      { account: 'WALLET', amount: '50.000', currencyCode: 'SYP', walletId: 'w-syp', rate: '0.0001' },
      { account: 'EQUITY_OPENING', amount: '-30.000', currencyCode: 'SYP', rate: '0.0001' },
      { account: 'EQUITY_OPENING', amount: '-20.000', currencyCode: 'SYP', rate: '0.0002' },
      { account: 'WALLET', amount: '10.000', currencyCode: 'JOD', walletId: 'w-jod' },
      { account: 'EQUITY_OPENING', amount: '-10.000', currencyCode: 'JOD' },
    ] }), allowUnrated: true })), 'UNBALANCED');
  });

  it('the database keeps «rate and base figure together» and the rating is ONCE, and only that', async () => {
    const { entry } = await tx((t) => post(t, { ...jod('rate-1'), allowUnrated: true }));
    const [a, b] = entry.lines;
    await expect(c().$executeRaw`UPDATE journal_line SET rate = 1.41 WHERE id = ${a!.id}`).rejects.toThrow(); // one of the two figures alone
    await expect(c().$executeRaw`UPDATE journal_line SET amount = 7, rate = 1.41, "amountBase" = 9.87 WHERE id = ${a!.id}`).rejects.toThrow(/append-only/); // another column moved
    await expect(c().$executeRaw`UPDATE journal_line SET rate = 0, "amountBase" = 0 WHERE id = ${a!.id}`).rejects.toThrow(); // a zero rate is no rate
    await expect(c().$executeRaw`DELETE FROM journal_line WHERE id = ${a!.id}`).rejects.toThrow(/append-only/);
    // both lines rated in one transaction → allowed; a rating that unbalances the entry is refused at commit
    // a figure that is not amount × rate is refused by the guard itself
    await expect(c().$executeRaw`UPDATE journal_line SET rate = 1.41, "amountBase" = 140 WHERE id = ${a!.id}`).rejects.toThrow(/append-only/);
    // two lines of one entry rated at different rates would leave a base residue: refused at commit
    await expect(tx(async (t) => {
      await t.$executeRaw`UPDATE journal_line SET rate = 1.41, "amountBase" = 141 WHERE id = ${a!.id}`;
      await t.$executeRaw`UPDATE journal_line SET rate = 1.5, "amountBase" = -150 WHERE id = ${b!.id}`;
    })).rejects.toThrow(/does not balance/);
    await tx(async (t) => {
      await t.$executeRaw`UPDATE journal_line SET rate = 1.41, "amountBase" = 141 WHERE id = ${a!.id}`;
      await t.$executeRaw`UPDATE journal_line SET rate = 1.41, "amountBase" = -141 WHERE id = ${b!.id}`;
    });
    const rated = await c().journalLine.findUniqueOrThrow({ where: { id: a!.id } });
    expect([rated.rate!.toString(), rated.amountBase!.toString()]).toEqual(['1.41', '141']);
    // rated once: a second rating is refused
    await expect(c().$executeRaw`UPDATE journal_line SET rate = 1.5, "amountBase" = 150 WHERE id = ${a!.id}`).rejects.toThrow(/append-only/);
  });

  it('reversing an unrated entry gives an unrated reversal that balances; a replay for a caller that did not ask for unrated is refused', async () => {
    const { entry } = await tx((t) => post(t, { ...jod('rev-1'), allowUnrated: true }));
    const r = await tx((t) => reverse(t, entry.id, 'سجلناه بالغلط'));
    expect(r.entry.lines.map((l) => [l.amount.toString(), l.rate, l.amountBase])).toEqual([['-100', null, null], ['100', null, null]]);
    await refuse(tx((t) => post(t, jod('rev-1'))), 'UNRATED');
    expect((await ledgerIsBalanced(c())).ok).toBe(true);
  });
});
