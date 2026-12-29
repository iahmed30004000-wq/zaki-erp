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
  let today = '', syp = '', usd = '', country = '';
  const c = () => h.client;

  beforeAll(async () => {
    h = (await makeDb())!;
    today = await todayOf(c());
    country = (await c().country.create({ data: { code: 'XQ', name: 'بلد الختم', currencyCode: 'SYP', minorUnit: 0, timezone: 'UTC' } })).id;
    syp = (await createWallet(c(), { name: 'ليرة الختم', currencyCode: 'SYP', kind: 'BANK', countryId: country, storeIds: [] }, 'u')).id;
    usd = (await createWallet(c(), { name: 'دولار الختم', currencyCode: 'USD', kind: 'BANK', countryId: country, storeIds: [] }, 'u')).id;
  }, 60_000);
  afterAll(async () => h?.drop());
  /** A day counted from today, so no night ever lands on a day an earlier test already saved (the days used to be fixed, and failed on the day they named). */
  const after = (n: number) => { const d = new Date(`${today}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };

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

  it('a line rated BEFORE the night is counted by it, and the night waits while a rating pass runs', async () => {
    const posted = await c().$transaction((tx) => post(tx, { key: 'ra-4', occurredOn: '2026-11-23', docType: 'TEST', docId: 'ra4', allowUnrated: true, lines: [{ account: 'EXPENSE', amount: '700', currencyCode: 'SYP' }, { account: 'WALLET', amount: '-700', currencyCode: 'SYP', walletId: syp, countryId: country }] }));
    await setManualRate(c(), { day: '2026-11-23', code: 'SYP', rate: '0.002', userId: null });
    await rateWaiting(c(), { code: 'SYP', day: '2026-11-23' });
    const night = await takeSnapshot(c(), after(1)); // never today: the first test already saved today's night, a day has one night, and the proof reads the newest
    const proof = await checkIntegrity(c());
    expect(proof.problems).toEqual([]);
    expect(proof.figures.recomputedLedger).toBe(proof.figures.snapshotLedger);
    expect((await c().journalLine.findMany({ where: { entryId: posted.entry.id } })).every((l) => l.ratedAt !== null && l.ratedAt <= night.createdAt)).toBe(true);
    // while a pass holds its lock the night is not taken (it tries again, then says so)
    let release!: () => void;
    const held = new Promise<void>((r) => (release = r));
    const holder = c().$transaction(async (tx) => { await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('rating-pass'))`; await held; }, { timeout: 30_000 });
    await new Promise((r) => setTimeout(r, 200));
    await expect(takeSnapshot(c(), after(2), { tries: 2, waitMs: 20 })).rejects.toThrow(/شغّال/);
    release();
    await holder;
    expect((await takeSnapshot(c(), after(2))).day.toISOString().slice(0, 10)).toBe(after(2));
  });

  it('a line cannot be INSERTED with a stamp — a balanced pair slipped into an old night is still caught by the proof', async () => {
    const posted = await c().$transaction((tx) => post(tx, { key: 'ra-3', occurredOn: '2026-11-21', docType: 'TEST', docId: 'ra3', lines: [{ account: 'EXPENSE', amount: '10', currencyCode: 'USD' }, { account: 'WALLET', amount: '-10', currencyCode: 'USD', walletId: usd }] }));
    await takeSnapshot(c(), after(10)); // later than the other nights: the proof reads the newest
    expect((await checkIntegrity(c())).problems).toEqual([]);
    const eid = posted.entry.id;
    // the forged stamp is refused outright
    await expect(c().$executeRawUnsafe(`INSERT INTO journal_line (id, "entryId", pos, account, amount, "currencyCode", rate, "amountBase", "ratedAt") VALUES ('f1', '${eid}', 5, 'WALLET', 3, 'USD', 1, 3, now()), ('f2', '${eid}', 6, 'INCOME_OTHER', -3, 'USD', 1, -3, now())`)).rejects.toThrow();
    // without the stamp the same pair is accepted by the ledger (it balances) and the old night reads CHANGED
    await c().$executeRawUnsafe(`INSERT INTO journal_line (id, "entryId", pos, account, amount, "currencyCode", rate, "amountBase") VALUES ('f1', '${eid}', 5, 'WALLET', 3, 'USD', 1, 3), ('f2', '${eid}', 6, 'INCOME_OTHER', -3, 'USD', 1, -3)`);
    expect((await checkIntegrity(c())).problems.map((p) => p.code)).toContain('SNAPSHOT_CHANGED');
  });
});
