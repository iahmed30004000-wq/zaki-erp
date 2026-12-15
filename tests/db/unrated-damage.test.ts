import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { approveDamage } from '@/core/damage/approve';
import { requestDamage } from '@/core/damage/request';
import { settleReceivable } from '@/core/damage/settle';
import { createItem } from '@/core/items/items';
import { ledgerIsBalanced, walletBalance } from '@/core/ledger/balance';
import { D } from '@/core/money/decimal';
import { setManualRate } from '@/core/rates/rates';
import { receiveBatch } from '@/core/stock/receive';
import { rateWaiting } from '@/core/stock/rating-pass';
import { createWallet } from '@/core/wallets/wallets';
import { todayOf } from '@/core/rates/rates';
import { hasDb, makeDb } from '../helpers/tempdb';

vi.stubEnv('ENCRYPTION_KEY', 'ab'.repeat(32));

/** Fix 1c-3: a compensation that arrives in a wallet whose currency has no rate yet, and goods sold outside for such a wallet, are saved; the rating pass finishes them. */
describe.runIf(hasDb)('damage settle and sold-outside in a currency with no rate (real Postgres)', () => {
  let h: NonNullable<Awaited<ReturnType<typeof makeDb>>>;
  let today = '', wh = '', usd = '', syp = '', goods = '';
  let reasons: Record<string, string> = {};
  const c = () => h.client;
  const keeper = 'keeper-1', checker = 'checker-1';
  const acct = async (account: string) => D((await c().journalLine.aggregate({ where: { account }, _sum: { amountBase: true } }))._sum.amountBase ?? '0');
  const prod = async (name: string) => (await createItem(c(), { name, kind: 'PRODUCT', sourcing: 'IN_HOUSE' }, keeper)).id;
  const buy = (itemId: string, qty: string, amount: string) => receiveBatch(c(), { itemId, warehouseId: wh, day: today, qty, costLines: [{ costTypeId: goods, amount, walletId: usd }], proofNote: 'فاتورة ورقية' }, keeper);
  const ask = (itemId: string, qty: string, reason: string) => requestDamage(c(), { targetKind: 'MATERIAL', warehouseId: wh, itemId, qty, reasonId: reasons[reason]! } as never, keeper);

  beforeAll(async () => {
    h = (await makeDb())!;
    today = await todayOf(c());
    const country = (await c().country.create({ data: { code: 'XE', name: 'بلد التعويض', currencyCode: 'SYP', minorUnit: 0, timezone: 'UTC' } })).id;
    wh = (await c().warehouse.create({ data: { countryId: country, name: 'مخزن' } })).id;
    usd = (await createWallet(c(), { name: 'دولار', currencyCode: 'USD', kind: 'BANK', countryId: country, storeIds: [] }, keeper)).id;
    syp = (await createWallet(c(), { name: 'ليرة', currencyCode: 'SYP', kind: 'BANK', countryId: country, storeIds: [] }, keeper)).id;
    goods = (await c().costType.create({ data: { name: 'بضاعة', sortOrder: 90 } })).id;
    reasons = Object.fromEntries((await c().damageReason.findMany()).map((r) => [r.name, r.id]));
  }, 60_000);
  afterAll(async () => h?.drop());

  it('goods sold outside for a wallet with no rate: saved, the stock leaves at cost, the sale waits for the rate', async () => {
    const p = await prod('منتج مباع برّا');
    await buy(p, '10', '4');
    const req = await ask(p, '5', 'بيع برّا النظام');
    const cogs0 = await acct('COGS');
    const sold = await approveDamage(c(), { orderId: req.id, outcome: 'SOLD_OUTSIDE', walletId: syp, soldAmount: '4000' } as never, checker);
    expect(sold.pendingRate).toMatch(/سعر صرف/);
    expect((await acct('COGS')).minus(cogs0).toString()).toBe('2');
    expect((await walletBalance(c(), syp)).SYP).toBe('4000.000');
    expect(await c().journalLine.count({ where: { account: 'INCOME_OTHER', amountBase: null } })).toBe(1);
    expect((await ledgerIsBalanced(c())).ok).toBe(true);
  });

  it('a claim paid into a wallet with no rate: saved and closed; the rate then books the difference', async () => {
    const p = await prod('منتج');
    await buy(p, '10', '4');
    const req = await ask(p, '5', 'مرتجع للمورّد');
    const out = await approveDamage(c(), { orderId: req.id, outcome: 'COMPENSATED', debtorKind: 'SUPPLIER', debtorRef: 'مورّد' } as never, checker);
    await settleReceivable(c(), { receivableId: out.receivableId!, walletId: syp, amount: '3000', day: today }, checker);
    expect((await c().receivable.findUniqueOrThrow({ where: { id: out.receivableId! } })).status).toBe('SETTLED');
    expect((await walletBalance(c(), syp)).SYP).toBe('7000.000'); // 4000 from the sale outside + 3000
    const waiting = await c().journalLine.count({ where: { receivableId: out.receivableId!, amountBase: null } });
    expect(waiting).toBe(2);
    expect((await ledgerIsBalanced(c())).ok).toBe(true);
    // 2.000 owed (5 × 0.4). 3000 SYP at 0.0005 = 1.5 → 0.5 of difference
    await setManualRate(c(), { day: today, code: 'SYP', rate: '0.0005', userId: null });
    const r = await rateWaiting(c(), { code: 'SYP', day: today });
    expect(r.entries).toBe(2); // the claim and the sale outside
    expect((await c().journalLine.count({ where: { receivableId: out.receivableId!, amountBase: null } }))).toBe(0);
    const fx = await c().journalLine.aggregate({ where: { account: 'FX_DIFF', receivableId: out.receivableId! }, _sum: { amountBase: true } });
    expect(D(fx._sum.amountBase ?? '0').toString()).toBe('0.5');
    const left = await c().journalLine.aggregate({ where: { account: 'RECEIVABLE_COMPENSATION', receivableId: out.receivableId! }, _sum: { amountBase: true } });
    expect(D(left._sum.amountBase ?? '0').toString()).toBe('0');
    expect((await ledgerIsBalanced(c())).ok).toBe(true);
  });

  it('a claim paid at a rate with many places: the gap lands in «فرق صرف» and the rated lines add to zero', async () => {
    const p = await prod('منتج الفرق');
    await buy(p, '5', '1');
    const req = await ask(p, '5', 'مرتجع للمورّد');
    const out = await approveDamage(c(), { orderId: req.id, outcome: 'COMPENSATED', debtorKind: 'SUPPLIER', debtorRef: 'مورّد ج' } as never, checker);
    const day2 = '2020-01-02';
    const s = await settleReceivable(c(), { receivableId: out.receivableId!, walletId: syp, amount: '777', day: day2 }, checker);
    expect(s.pendingRate).toMatch(/سعر صرف/);
    await setManualRate(c(), { day: day2, code: 'SYP', rate: '0.0012345', userId: null });
    await rateWaiting(c(), { code: 'SYP', day: day2 });
    const lines = await c().journalLine.findMany({ where: { entryId: s.entryId } });
    expect(lines.every((l) => l.amountBase !== null)).toBe(true);
    expect(lines.reduce((t, l) => t.plus(D(l.amountBase!)), D('0')).toString()).toBe('0');
    const fx = lines.filter((l) => l.account === 'FX_DIFF').reduce((t, l) => t.plus(D(l.amountBase!)), D('0'));
    expect(fx.isNegative()).toBe(false); // 777 × 0.0012345 = 0.959 against 1 owed: a little less arrived, so the gap (owed − got) is positive
  });
});
