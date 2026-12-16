import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { payNegativeReceivable } from '@/core/damage/settle';
import { defaultUnitId } from '@/core/items/items';
import { ledgerIsBalanced } from '@/core/ledger/balance';
import { OMS } from '@/core/links/contract';
import { registerLinkHandlers } from '@/core/links/handlers';
import { processInbox, receive } from '@/core/links/inbox';
import { D } from '@/core/money/decimal';
import { setManualRate, todayOf } from '@/core/rates/rates';
import { rateWaiting } from '@/core/stock/rating-pass';
import { createWallet } from '@/core/wallets/wallets';
import { hasDb, makeDb } from '../helpers/tempdb';

vi.stubEnv('ENCRYPTION_KEY', 'ab'.repeat(32));

/** «سدّ المستحق السالب»: a correction after the approval leaves what we owe back to the courier; paying it is one opposite entry that touches that receivable only. */
describe.runIf(hasDb)('paying back a negative courier receivable (real Postgres)', () => {
  let h: NonNullable<Awaited<ReturnType<typeof makeDb>>>;
  let today = '', w1 = '', wEur = '';
  const c = () => h.client;
  const user = 'test-user';
  let seq = 0;
  const feed = async (type: string, data: Record<string, unknown>) => {
    seq++;
    await receive(c(), 'PNR', [{ seq, type, key: `pnr:${type}:${seq}`, data }]);
    return processInbox(c(), 'PNR');
  };
  const line = (oi: string, pieces: number) => ({ order_item_id: oi, item_key: 'pn-item', variant_key: '', delivered_pieces: pieces });
  const walletBal = async (id: string) => D((await c().journalLine.aggregate({ where: { account: 'WALLET', walletId: id }, _sum: { amount: true } }))._sum.amount ?? '0').toString();
  const negative = async (stm: string) => c().receivable.findFirstOrThrow({ where: { docType: 'STATEMENT_CORRECTION', docId: { startsWith: (await c().statementPosting.findUniqueOrThrow({ where: { omsStatementId: stm } })).id } } });
  const makeNegative = async (stm: string, order: string) => {
    await feed('statement.matched', { statement_id: stm, store_id: 'pn-store', courier_code: 'C1', courier_name: 'شركة شحن تجريبية', currency: 'USD', total: '27.000', orders: [{ order_id: order, collected: '30.000', courier_fee: '3.000', lines: [line(`${order}a`, 1)] }] });
    await feed('statement.approved', { statement_id: stm, receipts: [{ receipt_id: `${stm}-rc`, wallet_id: w1, amount: '27.000', currency: 'USD', occurred_on: today }], gap: '0.000', gap_explanation_code: null });
    await feed('statement.order_corrected', { statement_id: stm, order_id: order, collected: '20.000', courier_fee: '3.000', lines: [line(`${order}a`, 1)] });
    return negative(stm);
  };

  beforeAll(async () => {
    h = (await makeDb())!;
    registerLinkHandlers();
    today = await todayOf(c());
    const country = (await c().country.create({ data: { code: 'XN', name: 'بلد التسوية', currencyCode: 'USD', minorUnit: 2, timezone: 'UTC' } })).id;
    await c().item.create({ data: { id: 'pn-item', sku: 'PN-ITEM', name: 'منتج', kind: 'PRODUCT', sourcing: 'READY', unitId: await defaultUnitId(c()) } });
    await c().storeMirror.create({ data: { id: 'pn-store', source: OMS, name: 'متجر', currencyCode: 'USD', status: 'ACTIVE', isSample: true } });
    w1 = (await createWallet(c(), { name: 'بنك', currencyCode: 'USD', kind: 'BANK', countryId: country, storeIds: ['pn-store'] }, user)).id;
    wEur = (await createWallet(c(), { name: 'يورو', currencyCode: 'EUR', kind: 'BANK', countryId: country, storeIds: ['pn-store'] }, user)).id;
    await setManualRate(c(), { code: 'EUR', day: today, rate: '1.1', userId: user });
    const utcDay = new Date().toISOString().slice(0, 10);
    if (utcDay !== today) await setManualRate(c(), { code: 'EUR', day: utcDay, rate: '1.1', userId: user });
  }, 60_000);
  afterAll(async () => h?.drop());

  it('a correction after approval leaves a negative receivable; paying it takes the whole amount out of a wallet of the same currency and closes it', async () => {
    const neg = await makeNegative('pn-1', 'po1');
    expect([neg.amount.toString(), neg.status]).toEqual(['-10', 'OPEN']);
    const before = await walletBal(w1);
    const r = await payNegativeReceivable(c(), { receivableId: neg.id, walletId: w1, day: today }, user);
    expect(r.pendingRate).toBeNull();
    expect(D(await walletBal(w1)).minus(D(before)).toString()).toBe('-10');
    const after = await c().receivable.findUniqueOrThrow({ where: { id: neg.id } });
    expect([after.status, after.settledWalletId, after.settledAmount?.toString(), after.amount.toString()]).toEqual(['SETTLED', w1, '10', '-10']);
    // the opening lines stay: the close is an opposite entry, and the statement's receivable (where the correction was booked) is back to zero
    const posting = await c().statementPosting.findUniqueOrThrow({ where: { omsStatementId: 'pn-1' } });
    const sum = await c().journalLine.aggregate({ where: { receivableId: posting.receivableId!, account: 'RECEIVABLE_COURIER' }, _sum: { amount: true } });
    expect(D(sum._sum.amount ?? '0').toString()).toBe('0');
    expect((await ledgerIsBalanced(c())).ok).toBe(true);
  });

  it('a day with no rate for the wallet currency: the money still moves, both lines wait for the rate, then are rated together', async () => {
    await feed('statement.matched', { statement_id: 'pn-4', store_id: 'pn-store', courier_code: 'C1', courier_name: 'شركة شحن تجريبية', currency: 'EUR', total: '27.000', orders: [{ order_id: 'po4', collected: '30.000', courier_fee: '3.000', lines: [line('po4a', 1)] }] });
    await feed('statement.approved', { statement_id: 'pn-4', receipts: [{ receipt_id: 'pn-4-rc', wallet_id: wEur, amount: '27.000', currency: 'EUR', occurred_on: today }], gap: '0.000', gap_explanation_code: null });
    await feed('statement.order_corrected', { statement_id: 'pn-4', order_id: 'po4', collected: '20.000', courier_fee: '3.000', lines: [line('po4a', 1)] });
    const neg = await negative('pn-4');
    const old = new Date(`${today}T00:00:00Z`);
    old.setUTCDate(old.getUTCDate() - 40);
    const r = await payNegativeReceivable(c(), { receivableId: neg.id, walletId: wEur, day: old.toISOString().slice(0, 10) }, user);
    expect(r.pendingRate).not.toBeNull();
    const lines = await c().journalLine.findMany({ where: { entryId: r.entryId } });
    expect(lines.map((l) => l.amountBase)).toEqual([null, null]);
    await setManualRate(c(), { code: 'EUR', day: old.toISOString().slice(0, 10), rate: '1.2', userId: user });
    await rateWaiting(c(), { code: 'EUR', day: old.toISOString().slice(0, 10) });
    const rated = await c().journalLine.findMany({ where: { entryId: r.entryId } });
    expect(rated.every((l) => l.amountBase !== null)).toBe(true);
    expect((await ledgerIsBalanced(c())).ok).toBe(true);
  });

  it('refuses a second payment, another currency, a positive receivable and a stopped wallet — and touches no other receivable', async () => {
    const neg = await makeNegative('pn-2', 'po2');
        await expect(payNegativeReceivable(c(), { receivableId: neg.id, walletId: wEur, day: today }, user)).rejects.toThrow('ما بنخمّن');
    await c().wallet.update({ where: { id: w1 }, data: { isActive: false } });
    await expect(payNegativeReceivable(c(), { receivableId: neg.id, walletId: w1, day: today }, user)).rejects.toThrow('موقوفة');
    await c().wallet.update({ where: { id: w1 }, data: { isActive: true } });
    await payNegativeReceivable(c(), { receivableId: neg.id, walletId: w1, day: today }, user);
    await expect(payNegativeReceivable(c(), { receivableId: neg.id, walletId: w1, day: today }, user)).rejects.toThrow('انسدّ من قبل');
    // a correction UP (owed to us) is a positive receivable of the same kind: refused too
    await feed('statement.order_corrected', { statement_id: 'pn-1', order_id: 'po1', collected: '40.000', courier_fee: '3.000', lines: [line('po1a', 1)] });
    const upward = await c().receivable.findFirstOrThrow({ where: { docType: 'STATEMENT_CORRECTION', status: 'OPEN', amount: { gt: 0 } } });
    await expect(payNegativeReceivable(c(), { receivableId: upward.id, walletId: w1, day: today }, user)).rejects.toThrow('مش مستحق علينا');
    await feed('statement.matched', { statement_id: 'pn-3', store_id: 'pn-store', courier_code: 'C1', courier_name: 'شركة شحن تجريبية', currency: 'USD', total: '27.000', orders: [{ order_id: 'po3', collected: '30.000', courier_fee: '3.000', lines: [line('po3a', 1)] }] });
    const stmReceivable = await c().receivable.findUniqueOrThrow({ where: { id: (await c().statementPosting.findUniqueOrThrow({ where: { omsStatementId: 'pn-3' } })).receivableId! } });
    await expect(payNegativeReceivable(c(), { receivableId: stmReceivable.id, walletId: w1, day: today }, user)).rejects.toThrow('مش مستحق علينا');
    expect(await c().receivable.findUniqueOrThrow({ where: { id: stmReceivable.id } }).then((r) => [r.status, r.amount.toString()])).toEqual(['OPEN', '27']);
    expect(await c().journalEntry.count({ where: { docType: 'RECEIVABLE', docId: neg.id } })).toBe(1);
  });
});
