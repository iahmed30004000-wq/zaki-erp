import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { ledgerIsBalanced, walletBalance } from '@/core/ledger/balance';
import { D } from '@/core/money/decimal';
import { setManualRate, todayOf } from '@/core/rates/rates';
import { rateWaiting } from '@/core/stock/rating-pass';
import { createTransfer, listTransfers, reverseTransfer } from '@/core/wallets/transfers';
import { createWallet } from '@/core/wallets/wallets';
import { hasDb, makeDb } from '../helpers/tempdb';

vi.stubEnv('ENCRYPTION_KEY', 'ab'.repeat(32));

/** Fix 1c-4: a transfer between two wallets whose currencies have no rate for the day is saved; each currency balances by itself through «فرق صرف»; the rating pass finishes it. */
describe.runIf(hasDb)('a wallet transfer in currencies with no rate (real Postgres)', () => {
  let h: NonNullable<Awaited<ReturnType<typeof makeDb>>>;
  let day = '', syp = '', jod = '', syp2 = '', usd = '';
  const c = () => h.client;
  const user = 'test-user';
  const fx = async (entryId: string) => D((await c().journalLine.aggregate({ where: { entryId, account: 'FX_DIFF' }, _sum: { amountBase: true } }))._sum.amountBase ?? '0');

  beforeAll(async () => {
    h = (await makeDb())!;
    day = '2020-03-01'; // a day nobody typed a rate for
    await todayOf(c());
    const country = (await c().country.create({ data: { code: 'XQ', name: 'بلد التحويل', currencyCode: 'USD', minorUnit: 2, timezone: 'UTC' } })).id;
    const mk = async (name: string, code: string) => (await createWallet(c(), { name, currencyCode: code, kind: 'BANK', countryId: country, storeIds: [] }, user)).id;
    syp = await mk('ليرة', 'SYP');
    syp2 = await mk('ليرة ثانية', 'SYP');
    jod = await mk('دينار', 'JOD');
    usd = await mk('دولار', 'USD');
  }, 60_000);
  afterAll(async () => h?.drop());

  it('SYP → JOD with no rate for either: saved, each wallet true in its own currency, balanced per currency', async () => {
    const t = await createTransfer(c(), { fromWalletId: syp, toWalletId: jod, amountOut: '1000000', amountIn: '100', day }, user);
    expect((await walletBalance(c(), syp)).SYP).toBe('-1000000.000');
    expect((await walletBalance(c(), jod)).JOD).toBe('100.000');
    expect(await c().journalLine.count({ where: { entryId: t.entryId, amountBase: null } })).toBe(4);
    expect((await listTransfers(c())).find((r) => r.id === t.id)?.ratePending).toBe(true);
    expect((await ledgerIsBalanced(c())).ok).toBe(true);
    // rates typed: 1 000 000 SYP × 0.0001 = 100 USD out; 100 JOD × 1.41 = 141 USD in → 41 USD of difference (the same figure the rated path writes)
    await setManualRate(c(), { day, code: 'SYP', rate: '0.0001', userId: null });
    await setManualRate(c(), { day, code: 'JOD', rate: '1.41', userId: null });
    const r = await rateWaiting(c(), { day });
    expect(r.entries).toBeGreaterThanOrEqual(1);
    expect(await c().journalLine.count({ where: { entryId: t.entryId, amountBase: null } })).toBe(0);
    expect((await fx(t.entryId)).toString()).toBe('-41');
    expect((await listTransfers(c())).find((r) => r.id === t.id)?.ratePending).toBe(false);
    const all = await c().journalLine.findMany({ where: { entryId: t.entryId } });
    expect(all.reduce((s, l) => s.plus(D(l.amountBase!)), D('0')).toString()).toBe('0');
  });

  it('USD → SYP: the rated side is rated at once, only the missing currency waits', async () => {
    const t = await createTransfer(c(), { fromWalletId: usd, toWalletId: syp2, amountOut: '10', amountIn: '1500', day: '2020-03-02' }, user);
    const lines = await c().journalLine.findMany({ where: { entryId: t.entryId } });
    expect(lines.filter((l) => l.amountBase === null).every((l) => l.currencyCode === 'SYP')).toBe(true);
    expect(lines.some((l) => l.currencyCode === 'USD' && l.amountBase !== null)).toBe(true);
    expect((await ledgerIsBalanced(c())).ok).toBe(true);
  });

  it('two wallets of one currency with no rate: saved with nothing to rate; and a waiting transfer can be reversed', async () => {
    const t = await createTransfer(c(), { fromWalletId: syp, toWalletId: syp2, amountOut: '500', day: '2020-03-03' }, user);
    expect(await c().journalLine.count({ where: { entryId: t.entryId, account: 'FX_DIFF' } })).toBe(0);
    await reverseTransfer(c(), t.id, 'غلط', user);
    expect((await ledgerIsBalanced(c())).ok).toBe(true);
  });

  it('a waiting cross-currency transfer with a commission can be reversed, and both entries are rated at one rate when it comes', async () => {
    const d = '2020-03-04';
    const t = await createTransfer(c(), { fromWalletId: syp, toWalletId: jod, amountOut: '2000', amountIn: '0.2', commission: '10', day: d }, user);
    const rev = await reverseTransfer(c(), t.id, 'غلط', user);
    await setManualRate(c(), { day: d, code: 'SYP', rate: '0.0001', userId: null });
    await setManualRate(c(), { day: d, code: 'JOD', rate: '1.41', userId: null });
    await rateWaiting(c(), { day: d });
    const lines = await c().journalLine.findMany({ where: { entryId: { in: [t.entryId, rev.id] } } });
    expect(lines.length).toBeGreaterThan(0);
    expect(lines.every((l) => l.amountBase !== null)).toBe(true);
    expect(lines.reduce((s, l) => s.plus(D(l.amountBase!)), D('0')).toString()).toBe('0');
  });

  it('the rated path and the waiting-then-rated path book the same «فرق صرف» for the same figures', async () => {
    await setManualRate(c(), { day: '2020-03-05', code: 'SYP', rate: '0.0001', userId: null });
    await setManualRate(c(), { day: '2020-03-05', code: 'JOD', rate: '1.41', userId: null });
    const rated = await createTransfer(c(), { fromWalletId: syp, toWalletId: jod, amountOut: '1234567', amountIn: '89.123', day: '2020-03-05' }, user);
    const waits = await createTransfer(c(), { fromWalletId: syp, toWalletId: jod, amountOut: '1234567', amountIn: '89.123', day: '2020-03-06' }, user);
    await setManualRate(c(), { day: '2020-03-06', code: 'SYP', rate: '0.0001', userId: null });
    await setManualRate(c(), { day: '2020-03-06', code: 'JOD', rate: '1.41', userId: null });
    await rateWaiting(c(), { day: '2020-03-06' });
    expect((await fx(waits.entryId)).toString()).toBe((await fx(rated.entryId)).toString());
  });
});
