import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { ledgerIsBalanced, sumLines } from '@/core/ledger/balance';
import { LedgerError } from '@/core/ledger/errors';
import { D } from '@/core/money/decimal';
import { dayToDate, setManualRate, todayOf } from '@/core/rates/rates';
import { setSetting } from '@/core/settings/settings';
import { approveClosing, closingRows, recordClosing } from '@/core/wallets/closing';
import { explainBalance, listMovements, recordMovement, reverseMovement } from '@/core/wallets/movements';
import { recordOpeningCount } from '@/core/wallets/opening';
import { createTransfer, deriveTransfer, listTransfers, reverseTransfer } from '@/core/wallets/transfers';
import { createWallet, listWallets, setWalletActive, setWalletStores, totalsOf, updateWallet, balanceOf } from '@/core/wallets/wallets';
import { hasDb, makeDb } from '../helpers/tempdb';

vi.stubEnv('ENCRYPTION_KEY', 'ab'.repeat(32));

const addDays = (day: string, n: number) => new Date(dayToDate(day).getTime() + n * 86_400_000).toISOString().slice(0, 10);

describe.runIf(hasDb)('wallets, movements, transfers and the daily closing (real Postgres)', () => {
  let h: NonNullable<Awaited<ReturnType<typeof makeDb>>>;
  let today = '';
  let jo = '';
  let sy = '';
  const c = () => h.client;
  const user = 'test-user';
  const other = 'test-other-user';
  beforeAll(async () => {
    h = (await makeDb())!;
    today = await todayOf(c());
    for (const day of [today, addDays(today, -1), addDays(today, -2)]) {
      await setManualRate(c(), { day, code: 'JOD', rate: '1.41', userId: null });
      await setManualRate(c(), { day, code: 'SYP', rate: '0.0001', userId: null });
    }
    jo = (await c().country.create({ data: { code: 'XJ', name: 'بلد تجريبي أ', currencyCode: 'JOD', minorUnit: 3, timezone: 'UTC' } })).id;
    sy = (await c().country.create({ data: { code: 'XS', name: 'بلد تجريبي ب', currencyCode: 'SYP', minorUnit: 0, timezone: 'UTC' } })).id;
    await c().storeMirror.createMany({
      data: [
        { id: 'st-a', source: 'OMS', name: 'متجر أ', countryId: jo, currencyCode: 'JOD', status: 'ACTIVE' },
        { id: 'st-b', source: 'OMS', name: 'متجر ب', countryId: sy, currencyCode: 'SYP', status: 'ACTIVE' },
      ],
    });
  }, 60_000);
  afterAll(async () => h?.drop());
  const wallet = (name: string, currencyCode: string, countryId: string, storeIds: string[] = [], kind: 'BANK' | 'CASH' = 'BANK') =>
    createWallet(c(), { name, currencyCode, kind, countryId, storeIds }, user);
  const refuse = (p: Promise<unknown>, part: string) => expect(p).rejects.toThrow(part);

  it('a wallet is created once with its links; the name, currency and country are checked', async () => {
    const w = await wallet('بنك أ', 'JOD', jo, ['st-a', 'st-b']);
    expect((await c().walletStoreLink.findMany({ where: { walletId: w.id } })).map((l) => l.storeId).sort()).toEqual(['st-a', 'st-b']);
    await refuse(wallet('بنك أ', 'JOD', jo), 'فيه محفظة بهالاسم');
    await refuse(createWallet(c(), { name: 'x', currencyCode: 'jo', kind: 'BANK', countryId: jo }, user), 'رمز العملة');
    await refuse(createWallet(c(), { name: 'y', currencyCode: 'JOD', kind: 'BOX' as never, countryId: jo }, user), 'نوع المحفظة');
    await refuse(wallet('z', 'JOD', jo, ['no-such-store']), 'متجر مو موجود');
    await refuse(wallet('w', 'JOD', 'no-country'), 'البلد');
    // the currency is not something an update can change
    await updateWallet(c(), w.id, { name: 'بنك أ — رئيسي' }, user);
    expect((await c().wallet.findUniqueOrThrow({ where: { id: w.id } })).currencyCode).toBe('JOD');
    await updateWallet(c(), w.id, { name: 'بنك أ' }, user);
  });

  it('tagged movements of two stores on one wallet: the store filters add up to the wallet’s total, and the real balance stays whole', async () => {
    const w = (await c().wallet.findUniqueOrThrow({ where: { name: 'بنك أ' } }));
    await refuse(recordMovement(c(), { walletId: w.id, type: 'OTHER_IN', amount: '10', day: today }, user), 'اختار متجر');
    await refuse(recordMovement(c(), { walletId: w.id, type: 'OTHER_IN', amount: '10', day: today, storeId: 'st-zzz' }, user), 'مو مربوط');
    await recordMovement(c(), { walletId: w.id, type: 'OTHER_IN', amount: '100', day: today, storeId: 'st-a', note: 'مبيعات' }, user);
    await recordMovement(c(), { walletId: w.id, type: 'OTHER_IN', amount: '40.5', day: today, storeId: 'st-b' }, user);
    await recordMovement(c(), { walletId: w.id, type: 'OTHER_IN', amount: '9.5', day: addDays(today, -1), storeId: 'st-a', commission: '0.5' }, user);
    const real = await balanceOf(c(), w);
    expect(real).toBe('149.500'); // 100 + 40.5 + 9.5 − 0.5
    const a = (await listWallets(c(), { storeId: 'st-a' })).find((r) => r.id === w.id)!;
    const b = (await listWallets(c(), { storeId: 'st-b' })).find((r) => r.id === w.id)!;
    expect(a.filtered).toBe('109.000'); // 100 + 9.5 − 0.5
    expect(b.filtered).toBe('40.500');
    expect(D(a.filtered!).plus(D(b.filtered!)).toFixed(3)).toBe(real);
    expect(a.balance).toBe(real); // the filter never renames the real balance
    expect(b.balance).toBe(real);
    // the country tag follows the store, and a Syria-tagged movement on a Jordan wallet is its own country filter
    const tags = await c().journalLine.findMany({ where: { walletId: w.id, account: 'WALLET', storeId: 'st-b' } });
    expect(tags.map((t) => t.countryId)).toEqual([sy]);
    const bySy = (await listWallets(c(), { countryId: sy })).find((r) => r.id === w.id)!;
    expect(bySy.filtered).toBe('40.500');
  });

  it('a wallet with one store tags it by itself; with none, a movement needs no store', async () => {
    const one = await wallet('صندوق أ', 'JOD', jo, ['st-a'], 'CASH');
    const e1 = await recordMovement(c(), { walletId: one.id, type: 'OTHER_IN', amount: '5', day: today }, user);
    expect((await c().journalLine.findFirstOrThrow({ where: { entryId: e1.id, account: 'WALLET' } })).storeId).toBe('st-a');
    const none = await wallet('صندوق ب', 'JOD', jo, [], 'CASH');
    const e2 = await recordMovement(c(), { walletId: none.id, type: 'OTHER_IN', amount: '5', day: today }, user);
    const line = await c().journalLine.findFirstOrThrow({ where: { entryId: e2.id, account: 'WALLET' } });
    expect(line.storeId).toBeNull();
    expect(line.countryId).toBe(jo);
  });

  it('the movement list carries a running balance, a commission beside the net, and «كيف انحسب؟» adds up to the balance', async () => {
    const w = await c().wallet.findUniqueOrThrow({ where: { name: 'بنك أ' } });
    const { rows } = await listMovements(c(), w.id);
    expect(rows[0]!.balanceAfter).toBe('149.500');
    const withCommission = rows.find((r) => r.commission !== '0.000')!;
    expect(withCommission).toMatchObject({ net: '9.000', commission: '0.500', day: addDays(today, -1) });
    expect(rows.at(-1)!.balanceAfter).toBe('9.000');
    const x = await explainBalance(c(), w.id);
    expect(x).toMatchObject({ opening: '0.000', in: '150.000', out: '0.500', balance: '149.500', inCount: 3, outCount: 1 });
  });

  it('the real day: not tomorrow, not before the owner’s earliest day', async () => {
    const w = await c().wallet.findUniqueOrThrow({ where: { name: 'بنك أ' } });
    await refuse(recordMovement(c(), { walletId: w.id, type: 'OTHER_IN', amount: '1', day: addDays(today, 1), storeId: 'st-a' }, user), 'بالمستقبل');
    await refuse(recordMovement(c(), { walletId: w.id, type: 'OTHER_IN', amount: '1', day: '2019-12-31', storeId: 'st-a' }, user), 'قديم كتير');
    await refuse(recordMovement(c(), { walletId: w.id, type: 'OTHER_IN', amount: '1', day: 'not-a-day', storeId: 'st-a' }, user), 'التاريخ');
    await refuse(recordMovement(c(), { walletId: w.id, type: 'OTHER_IN', amount: '0', day: today, storeId: 'st-a' }, user), 'أكبر من صفر');
    await refuse(recordMovement(c(), { walletId: w.id, type: 'OTHER_IN', amount: '1.2345', day: today, storeId: 'st-a' }, user), 'ثلاث منازل');
    await refuse(recordMovement(c(), { walletId: w.id, type: 'EXPENSE', amount: '1', day: today, storeId: 'st-a' }, user), 'نوع الحركة');
  });

  it('a day with no rate for the wallet’s currency is refused with the sentence, and nothing is written', async () => {
    const w = await wallet('بنك سوري', 'SYP', sy, ['st-b']);
    const before = await c().journalEntry.count();
    await expect(recordMovement(c(), { walletId: w.id, type: 'OTHER_IN', amount: '5', day: addDays(today, -30) }, user)).rejects.toBeInstanceOf(LedgerError);
    expect(await c().journalEntry.count()).toBe(before);
  });

  it('a mistake is a reversing entry with a reason: never a delete; twice is the same reversal; an opening and a transfer are not undone here', async () => {
    const w = await wallet('بنك للعكس', 'JOD', jo, ['st-a']);
    const e = await recordMovement(c(), { walletId: w.id, type: 'OTHER_IN', amount: '25', day: today }, user);
    await refuse(reverseMovement(c(), e.id, '  ', user), 'سبب العكس');
    const r1 = await reverseMovement(c(), e.id, 'كتبت مبلغ غلط', user);
    const r2 = await reverseMovement(c(), e.id, 'كتبت مبلغ غلط', user);
    expect(r2.id).toBe(r1.id);
    expect(await balanceOf(c(), w)).toBe('0.000');
    const { rows } = await listMovements(c(), w.id);
    expect(rows.map((r) => [r.label, r.net, r.reversed, r.isReversal])).toEqual([['عكس', '-25.000', false, true], ['داخل آخر', '25.000', true, false]]);
    await refuse(reverseMovement(c(), r1.id, 'x', user), 'ما بتنعكس');
    await expect(c().$executeRawUnsafe(`DELETE FROM journal_line WHERE "entryId" = '${e.id}'`)).rejects.toThrow();
    // no wallet code path deletes a ledger row, a transfer or a count
    for (const f of ['movements', 'transfers', 'opening', 'closing']) {
      const src = readFileSync(`src/core/wallets/${f}.ts`, 'utf8').replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '');
      expect(src, f).not.toMatch(/\.delete(Many)?\(/);
    }
  });

  it('an opening count: once, signed, never in the future, refused once the wallet moved; a zero count posts nothing', async () => {
    const w = await wallet('صندوق افتتاح', 'JOD', jo, [], 'CASH');
    const at = new Date();
    await refuse(recordOpeningCount(c(), { walletId: w.id, countedAmount: '100', countedByName: 'ab', countedAt: at, userId: user }), 'اسم اللي عدّ');
    await refuse(recordOpeningCount(c(), { walletId: w.id, countedAmount: '100', countedByName: 'أبو أحمد', countedAt: new Date(at.getTime() + 3_600_000), userId: user }), 'بالمستقبل');
    await refuse(recordOpeningCount(c(), { walletId: w.id, countedAmount: '-5', countedByName: 'أبو أحمد', countedAt: at, userId: user }), 'ثلاث منازل');
    const row = await recordOpeningCount(c(), { walletId: w.id, countedAmount: '1250.750', countedByName: 'أبو أحمد', countedAt: at, userId: user });
    expect(row.entryId).toBeTruthy();
    expect(await balanceOf(c(), w)).toBe('1250.750');
    await refuse(recordOpeningCount(c(), { walletId: w.id, countedAmount: '1', countedByName: 'أبو أحمد', countedAt: at, userId: user }), 'مرة وحدة');
    const x = await explainBalance(c(), w.id);
    expect(x).toMatchObject({ opening: '1250.750', in: '0.000', out: '0.000', balance: '1250.750' });

    const moved = await wallet('صندوق تحرّك', 'JOD', jo, [], 'CASH');
    await recordMovement(c(), { walletId: moved.id, type: 'OTHER_IN', amount: '3', day: today }, user);
    await refuse(recordOpeningCount(c(), { walletId: moved.id, countedAmount: '50', countedByName: 'أبو أحمد', countedAt: at, userId: user }), 'الإقفال اليومي');

    const zero = await wallet('صندوق صفر', 'JOD', jo, [], 'CASH');
    const z = await recordOpeningCount(c(), { walletId: zero.id, countedAmount: '0', countedByName: 'أبو أحمد', countedAt: at, userId: user });
    expect(z.entryId).toBeNull();
    // written once: the database refuses an edit or a delete of the count
    await expect(c().$executeRawUnsafe(`UPDATE wallet_opening SET "countedAmount" = 1 WHERE id = '${row.id}'`)).rejects.toThrow('written once');
    await expect(c().$executeRawUnsafe(`DELETE FROM wallet_opening WHERE id = '${row.id}'`)).rejects.toThrow('written once');
  });

  it('what the two typed figures mean: the rate gives the amount in, the amount in gives the rate, never both', () => {
    const a = deriveTransfer({ amountOut: '100', rate: '1.41', sameCurrency: false });
    expect([a.amountIn.toString(), a.rate.toString()]).toEqual(['141', '1.41']);
    const b = deriveTransfer({ amountOut: '100', amountIn: '141.2', sameCurrency: false });
    expect([b.amountIn.toString(), b.rate.toString()]).toEqual(['141.2', '1.412']);
    expect(() => deriveTransfer({ amountOut: '100', rate: '1.41', amountIn: '141', sameCurrency: false })).toThrow('امسح واحد منهم');
    expect(() => deriveTransfer({ amountOut: '100', sameCurrency: false })).toThrow('اكتب السعر أو المبلغ الواصل');
    expect(deriveTransfer({ amountOut: '100', sameCurrency: true }).amountIn.toString()).toBe('100');
  });

  it('a transfer JOD→USD with a commission posts balanced; both wallets move by the typed amounts; the number comes from the sequence', async () => {
    const from = await wallet('أردني للتحويل', 'JOD', jo, [], 'BANK');
    const to = await wallet('دولار للتحويل', 'USD', jo, [], 'BANK');
    await recordMovement(c(), { walletId: from.id, type: 'OTHER_IN', amount: '1000', day: today }, user);
    const t = await createTransfer(c(), { fromWalletId: from.id, toWalletId: to.id, amountOut: '100', amountIn: '140', commission: '2.5', day: today, note: 'تحويل تجريبي' }, user);
    expect(t.number).toBe('T-000001');
    expect(await balanceOf(c(), from)).toBe('897.500'); // 1000 − 100 − 2.5
    expect(await balanceOf(c(), to)).toBe('140.000');
    expect((await ledgerIsBalanced(c())).ok).toBe(true);
    // 100 JOD at 1.41 = 141.000000 base; 140 USD = 140 base; the 1.000000 left is the explicit FX line
    const fx = await c().journalLine.findFirstOrThrow({ where: { entryId: t.entryId, account: 'FX_DIFF' } });
    expect(D(fx.amountBase!).toFixed(6)).toBe('1.000000');
    const commission = await c().journalLine.findMany({ where: { entryId: t.entryId, isCommission: true }, orderBy: { pos: 'asc' } });
    expect(commission.map((l) => [l.account, l.amount.toString()])).toEqual([['EXPENSE', '2.5'], ['WALLET', '-2.5']]);
    expect((await c().journalLine.findFirstOrThrow({ where: { id: commission[0]!.id } })).expenseTypeId).toBeTruthy();
    const second = await createTransfer(c(), { fromWalletId: from.id, toWalletId: to.id, amountOut: '10', rate: '1.4', day: today }, user);
    expect(second.number).toBe('T-000002');
    expect(second.amountIn.toString()).toBe('14');
    expect(D(second.rate).toString()).toBe('1.4');
    // written once
    await expect(c().$executeRawUnsafe(`UPDATE wallet_transfer SET note = 'x' WHERE id = '${t.id}'`)).rejects.toThrow('written once');
  });

  it('a transfer is refused when it makes no sense: the same wallet, both figures, no figure, a rate-less day', async () => {
    const a = await wallet('تحويل س1', 'JOD', jo, [], 'BANK');
    const b = await wallet('تحويل س2', 'JOD', jo, [], 'BANK');
    const usd = await wallet('تحويل دولار', 'USD', jo, [], 'BANK');
    await refuse(createTransfer(c(), { fromWalletId: a.id, toWalletId: a.id, amountOut: '1', day: today }, user), 'محفظتين مختلفتين');
    await refuse(createTransfer(c(), { fromWalletId: a.id, toWalletId: usd.id, amountOut: '1', rate: '1.4', amountIn: '1.4', day: today }, user), 'امسح واحد منهم');
    await refuse(createTransfer(c(), { fromWalletId: a.id, toWalletId: usd.id, amountOut: '1', day: today }, user), 'اكتب السعر أو المبلغ الواصل');
    await refuse(createTransfer(c(), { fromWalletId: a.id, toWalletId: b.id, amountOut: '10', amountIn: '9', day: today }, user), 'بيساوي الطالع');
    await expect(createTransfer(c(), { fromWalletId: a.id, toWalletId: usd.id, amountOut: '1', rate: '1.4', day: addDays(today, -40) }, user)).rejects.toBeInstanceOf(LedgerError);
    const t = await createTransfer(c(), { fromWalletId: a.id, toWalletId: b.id, amountOut: '10', day: today }, user);
    expect(t.amountIn.toString()).toBe('10');
    expect(await c().journalLine.count({ where: { entryId: t.entryId, account: 'FX_DIFF' } })).toBe(0);
  });

  it('undoing a transfer reverses both legs and the commission in one entry; twice is the same entry', async () => {
    const a = await wallet('عكس س1', 'JOD', jo, [], 'BANK');
    const b = await wallet('عكس س2', 'USD', jo, [], 'BANK');
    await recordMovement(c(), { walletId: a.id, type: 'OTHER_IN', amount: '500', day: today }, user);
    const t = await createTransfer(c(), { fromWalletId: a.id, toWalletId: b.id, amountOut: '100', rate: '1.41', commission: '1', day: today }, user);
    expect(await balanceOf(c(), a)).toBe('399.000');
    await refuse(reverseTransfer(c(), t.id, '', user), 'سبب العكس');
    const r1 = await reverseTransfer(c(), t.id, 'غلط بالمحفظة', user);
    const r2 = await reverseTransfer(c(), t.id, 'غلط بالمحفظة', user);
    expect(r2.id).toBe(r1.id);
    expect(await balanceOf(c(), a)).toBe('500.000');
    expect(await balanceOf(c(), b)).toBe('0.000');
    expect((await ledgerIsBalanced(c())).ok).toBe(true);
    const row = (await listTransfers(c(), { walletId: a.id }))[0]!;
    expect(row).toMatchObject({ number: t.number, reversed: true, amountOut: '100.000', amountIn: '141.000' });
    await refuse(reverseMovement(c(), t.entryId, 'x', user), 'شاشة التحويلات');
  });

  it('a wallet that holds money cannot be stopped; at zero it can, and comes back', async () => {
    const w = await wallet('للإيقاف', 'JOD', jo, [], 'CASH');
    await recordMovement(c(), { walletId: w.id, type: 'OTHER_IN', amount: '7', day: today }, user);
    await refuse(setWalletActive(c(), w.id, false, user), 'فيها رصيد');
    const e = await c().journalEntry.findFirstOrThrow({ where: { docType: 'WALLET_IN', lines: { some: { walletId: w.id } } } });
    await reverseMovement(c(), e.id, 'تجربة', user);
    await setWalletActive(c(), w.id, false, user);
    await refuse(recordMovement(c(), { walletId: w.id, type: 'OTHER_IN', amount: '1', day: today }, user), 'موقوفة');
    expect((await listWallets(c(), {})).some((r) => r.id === w.id)).toBe(false);
    expect((await listWallets(c(), { includeStopped: true })).some((r) => r.id === w.id)).toBe(true);
    await setWalletActive(c(), w.id, true, user);
  });

  it('the stores of a wallet can change; old movements keep their tag', async () => {
    const w = await wallet('تغيير المتاجر', 'JOD', jo, ['st-a'], 'BANK');
    const e = await recordMovement(c(), { walletId: w.id, type: 'OTHER_IN', amount: '2', day: today }, user);
    await setWalletStores(c(), w.id, ['st-b'], user);
    expect((await c().walletStoreLink.findMany({ where: { walletId: w.id } })).map((l) => l.storeId)).toEqual(['st-b']);
    expect((await c().journalLine.findFirstOrThrow({ where: { entryId: e.id, account: 'WALLET' } })).storeId).toBe('st-a');
  });

  it('the daily closing: a difference needs a written reason; the approver is never the recorder; once a day per wallet', async () => {
    const w = await wallet('للإقفال', 'JOD', jo, [], 'CASH');
    await recordMovement(c(), { walletId: w.id, type: 'OTHER_IN', amount: '100', day: today }, user);
    const rows = await closingRows(c(), today);
    expect(rows.find((r) => r.walletId === w.id)).toMatchObject({ book: '100.000', closing: null });
    await refuse(recordClosing(c(), { walletId: w.id, day: today, counted: '95', userId: user }), 'اكتب تفسيره');
    const closing = await recordClosing(c(), { walletId: w.id, day: today, counted: '95', explanation: 'سلفة للسائق بدون قيد', userId: user });
    expect(closing.difference.toString()).toBe('-5');
    await refuse(recordClosing(c(), { walletId: w.id, day: today, counted: '100', userId: user }), 'موجود من قبل');
    await expect(approveClosing(c(), closing.id, user)).rejects.toMatchObject({ code: 'SEGREGATION_OF_DUTIES' });
    const done = await approveClosing(c(), closing.id, other);
    expect(done.approvedById).toBe(other);
    expect((await approveClosing(c(), closing.id, 'someone-else')).approvedById).toBe(other); // approving again changes nothing
    // a matching count needs no words
    const w2 = await wallet('للإقفال ٢', 'JOD', jo, [], 'CASH');
    const ok = await recordClosing(c(), { walletId: w2.id, day: today, counted: '0', userId: user });
    expect(ok.difference.toString()).toBe('0');
  });

  it('the totals add the real balances; the whole ledger is still balanced', async () => {
    const all = await listWallets(c(), {});
    const t = await totalsOf(c(), all.map((r) => r.id));
    expect(t.perCurrency.map((p) => p.currencyCode)).toEqual(['JOD', 'SYP', 'USD'].filter((x) => t.perCurrency.some((p) => p.currencyCode === x)));
    const s = await sumLines(c(), { account: 'WALLET' });
    expect(t.base).toBe(D(s.amountBase).toFixed(6));
    expect((await ledgerIsBalanced(c())).ok).toBe(true);
  });

  it('the transfer prefix and the commission type are the owner’s settings', async () => {
    await setSetting(c(), 'wallets.transferPrefix', 'ح-', null);
    const a = await wallet('بادئة س1', 'JOD', jo, [], 'BANK');
    const b = await wallet('بادئة س2', 'JOD', jo, [], 'BANK');
    const t = await createTransfer(c(), { fromWalletId: a.id, toWalletId: b.id, amountOut: '1', day: today }, user);
    expect(t.number).toMatch(/^ح-\d{6}$/);
    await setSetting(c(), 'wallets.transferCommissionType', 'نوع غير موجود', null);
    await refuse(createTransfer(c(), { fromWalletId: a.id, toWalletId: b.id, amountOut: '1', commission: '0.1', day: today }, user), 'أنواع المصاريف');
  });
});
