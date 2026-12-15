import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { checkIntegrity, takeSnapshot } from '@/core/capital/snapshot';
import { post } from '@/core/ledger/post';
import { setManualRate, todayOf } from '@/core/rates/rates';
import { rateWaiting } from '@/core/stock/rating-pass';
import { createWallet } from '@/core/wallets/wallets';
import { hasDb, makeDb } from '../helpers/tempdb';

vi.stubEnv('ENCRYPTION_KEY', 'ab'.repeat(32));

/**
 * Fix 1c (15/12): WHEN a line was rated is kept (`ratedAt`, stamped by the database guard). A saved capital night stays true after a rate is typed later: the proof recomputes the night
 * without the lines that were rated after it. The entry here is the shape 1c writes — an expense paid from a wallet in its own currency, whose two lines are BOTH capital-relevant in
 * different ways (the wallet is capital, the expense is not): rating it DOES move today's capital, and must not move last night's.
 */
describe.runIf(hasDb)('a saved night does not change when a rate is typed later (real Postgres)', () => {
  let h: NonNullable<Awaited<ReturnType<typeof makeDb>>>;
  let today = '', syp = '', country = '';
  const c = () => h.client;

  beforeAll(async () => {
    h = (await makeDb())!;
    today = await todayOf(c());
    country = (await c().country.create({ data: { code: 'XQ', name: 'بلد الختم', currencyCode: 'SYP', minorUnit: 0, timezone: 'UTC' } })).id;
    syp = (await createWallet(c(), { name: 'ليرة الختم', currencyCode: 'SYP', kind: 'BANK', countryId: country, storeIds: [] }, 'u')).id;
  }, 60_000);
  afterAll(async () => h?.drop());

  it('rating a line after the night leaves the night true; the stamp is the database\'s and cannot be written by hand', async () => {
    const posted = await c().$transaction((tx) => post(tx, { key: 'ra-1', occurredOn: today, docType: 'TEST', docId: 'ra1', allowUnrated: true, lines: [{ account: 'EXPENSE', amount: '1000', currencyCode: 'SYP' }, { account: 'WALLET', amount: '-1000', currencyCode: 'SYP', walletId: syp, countryId: country }] }));
    expect(posted.entry.lines.every((l) => l.ratedAt === null)).toBe(true);
    const night = await takeSnapshot(c(), today);
    expect((await checkIntegrity(c())).problems).toEqual([]);

    await setManualRate(c(), { day: today, code: 'SYP', rate: '0.001', userId: null });
    const r = await rateWaiting(c(), { code: 'SYP', day: today });
    expect(r.lines).toBe(2);
    const after = await c().journalLine.findMany({ where: { entryId: posted.entry.id } });
    expect(after.every((l) => l.ratedAt !== null && l.ratedAt >= night.createdAt)).toBe(true);
    // the night kept its figures: nothing red, although the wallet line (capital) now has its base figure
    expect((await checkIntegrity(c())).problems).toEqual([]);
  });

  it('the stamp cannot be forged: the database overwrites what an update says, and refuses a second rating or any other change', async () => {
    const posted = await c().$transaction((tx) => post(tx, { key: 'ra-2', occurredOn: '2026-11-20', docType: 'TEST', docId: 'ra2', allowUnrated: true, lines: [{ account: 'EXPENSE', amount: '500', currencyCode: 'SYP' }, { account: 'WALLET', amount: '-500', currencyCode: 'SYP', walletId: syp, countryId: country }] }));
    const eid = posted.entry.id;
    // a hand-written stamp in the rating update is replaced by the database's clock (both lines in one statement: the entry must balance at commit)
    await c().$executeRawUnsafe(`UPDATE journal_line SET "rate" = 0.001, "amountBase" = round("amount" * 0.001, 6), "ratedAt" = '2000-01-01' WHERE "entryId" = '${eid}'`);
    const rows = await c().journalLine.findMany({ where: { entryId: eid } });
    expect(rows.every((r) => r.ratedAt !== null && r.ratedAt.getUTCFullYear() > 2020)).toBe(true);
    await expect(c().$executeRawUnsafe(`UPDATE journal_line SET "ratedAt" = '2000-01-01' WHERE "entryId" = '${eid}'`)).rejects.toThrow();
    await expect(c().$executeRawUnsafe(`UPDATE journal_line SET "rate" = 0.002, "amountBase" = round("amount" * 0.002, 6) WHERE "entryId" = '${eid}'`)).rejects.toThrow();
  });
});
