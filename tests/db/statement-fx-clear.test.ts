import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { defaultUnitId } from '@/core/items/items';
import { ledgerIsBalanced } from '@/core/ledger/balance';
import { OMS } from '@/core/links/contract';
import { registerLinkHandlers } from '@/core/links/handlers';
import { processInbox, receive } from '@/core/links/inbox';
import { D } from '@/core/money/decimal';
import { setManualRate, todayOf } from '@/core/rates/rates';
import { setSetting } from '@/core/settings/settings';
import { createWallet } from '@/core/wallets/wallets';
import { hasDb, makeDb } from '../helpers/tempdb';

vi.stubEnv('ENCRYPTION_KEY', 'ab'.repeat(32));

/**
 * The example the owner is shown: a statement of 100 booked when 1 unit = 2.00 base (200.00), received the day before at 1.50 (150.00).
 * Today's rule leaves 50.00 on the courier receivable for ever; with the switch on one more entry sweeps it to «فرق صرف» and the receivable ends at zero.
 */
describe.runIf(hasDb)('closing a courier statement at the booked rate (real Postgres)', () => {
  let h: NonNullable<Awaited<ReturnType<typeof makeDb>>>;
  let today = '', yesterday = '', earlier = '', wq = '';
  const c = () => h.client;
  const user = 'test-user';
  let seq = 0;
  const feed = async (type: string, data: Record<string, unknown>) => {
    seq++;
    await receive(c(), 'FXC', [{ seq, type, key: `fxc:${type}:${seq}`, data }]);
    return processInbox(c(), 'FXC');
  };
  const run = async (stm: string, order: string, day = yesterday) => {
    await feed('statement.matched', { statement_id: stm, store_id: 'fx-store', courier_code: 'C1', courier_name: 'شركة شحن تجريبية', currency: 'QQQ', total: '100.000', orders: [{ order_id: order, collected: '103.000', courier_fee: '3.000', lines: [{ order_item_id: `${order}a`, item_key: 'fx-item', variant_key: '', delivered_pieces: 1 }] }] });
    const r = await feed('statement.approved', { statement_id: stm, receipts: [{ receipt_id: `${stm}-rc`, wallet_id: wq, amount: '100.000', currency: 'QQQ', occurred_on: day }], gap: '0.000', gap_explanation_code: null });
    expect(r.stopped).toBe('NOTHING');
    const posting = await c().statementPosting.findUniqueOrThrow({ where: { omsStatementId: stm } });
    const sum = (account: string, byReceivable: boolean) => c().journalLine.aggregate({ where: { account, ...(byReceivable ? { receivableId: posting.receivableId! } : { entry: { docId: posting.id } }) }, _sum: { amountBase: true, amount: true } });
    return { receivableBase: D((await sum('RECEIVABLE_COURIER', true))._sum.amountBase ?? '0').toString(), fxBase: D((await sum('FX_DIFF', false))._sum.amountBase ?? '0').toString(), walletBase: D((await c().journalLine.aggregate({ where: { account: 'WALLET', walletId: wq, entry: { docId: posting.id } }, _sum: { amountBase: true } }))._sum.amountBase ?? '0').toString() };
  };

  beforeAll(async () => {
    h = (await makeDb())!;
    registerLinkHandlers();
    today = await todayOf(c());
    const y = new Date(`${today}T00:00:00Z`);
    y.setUTCDate(y.getUTCDate() - 1);
    yesterday = y.toISOString().slice(0, 10);
    const country = (await c().country.create({ data: { code: 'XF', name: 'بلد', currencyCode: 'QQQ', minorUnit: 2, timezone: 'UTC' } })).id;
    await c().item.create({ data: { id: 'fx-item', sku: 'FX-ITEM', name: 'منتج', kind: 'PRODUCT', sourcing: 'READY', unitId: await defaultUnitId(c()) } });
    await c().storeMirror.create({ data: { id: 'fx-store', source: OMS, name: 'متجر', currencyCode: 'QQQ', status: 'ACTIVE', isSample: true } });
    wq = (await createWallet(c(), { name: 'محفظة QQQ', currencyCode: 'QQQ', kind: 'BANK', countryId: country, storeIds: ['fx-store'] }, user)).id;
    await setManualRate(c(), { code: 'QQQ', day: today, rate: '2', userId: user });
    await setManualRate(c(), { code: 'QQQ', day: yesterday, rate: '1.5', userId: user });
    const e = new Date(`${today}T00:00:00Z`);
    e.setUTCDate(e.getUTCDate() - 2);
    earlier = e.toISOString().slice(0, 10);
    await setManualRate(c(), { code: 'QQQ', day: earlier, rate: '2.5', userId: user });
    const utcDay = new Date().toISOString().slice(0, 10);
    if (utcDay !== today) await setManualRate(c(), { code: 'QQQ', day: utcDay, rate: '2', userId: user });
  }, 60_000);
  afterAll(async () => h?.drop());

  it('OFF (today): the courier receivable keeps 50 base for ever; nothing goes to the exchange difference', async () => {
    const r = await run('fx-off', 'fo1');
    expect(r).toEqual({ receivableBase: '50', fxBase: '0', walletBase: '150' });
  });

  it('ON, a gain: received when 1 unit = 2.50 (250 against the booked 200): the receivable ends at zero and the exchange difference is a gain of 50', async () => {
    await setSetting(c(), 'statements.clearAtBookedRate', true, null);
    const r = await run('fx-gain', 'fo3', earlier);
    expect(r).toEqual({ receivableBase: '0', fxBase: '-50', walletBase: '250' });
    expect((await ledgerIsBalanced(c())).ok).toBe(true);
  });

  it('ON: one more entry sweeps the 50 to «فرق صرف»; the receivable ends at zero and the books stay balanced', async () => {
    await setSetting(c(), 'statements.clearAtBookedRate', true, null);
    const r = await run('fx-on', 'fo2');
    expect(r).toEqual({ receivableBase: '0', fxBase: '50', walletBase: '150' });
    expect((await ledgerIsBalanced(c())).ok).toBe(true);
    // a replay writes nothing more
    const entries = await c().journalEntry.count();
    await feed('statement.approved', { statement_id: 'fx-on', receipts: [{ receipt_id: 'fx-on-rc', wallet_id: wq, amount: '100.000', currency: 'QQQ', occurred_on: yesterday }], gap: '0.000', gap_explanation_code: null });
    expect(await c().journalEntry.count()).toBe(entries);
  });
});
