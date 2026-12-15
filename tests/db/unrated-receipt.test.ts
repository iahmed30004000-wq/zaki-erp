import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { sumLines, walletBalance } from '@/core/ledger/balance';
import { capitalOf } from '@/core/capital/capital';
import { addVariant, createItem } from '@/core/items/items';
import { setManualRate, todayOf } from '@/core/rates/rates';
import { batchesOfItem } from '@/core/stock/figures';
import { addCost } from '@/core/stock/add-cost';
import { priceBatch } from '@/core/stock/pricing';
import { previewReceipt, receiveBatch } from '@/core/stock/receive';
import { createWallet, totalsOf } from '@/core/wallets/wallets';
import { hasDb, makeDb } from '../helpers/tempdb';

vi.stubEnv('ENCRYPTION_KEY', 'ab'.repeat(32));

/**
 * Fix 1b (15/12): a receipt paid from a wallet whose currency has NO rate for the day saves anyway. The wallet is true in its own currency at once; the cost line keeps
 * its own amount with no rate and no base figure; the batch waits «بدون سعر» (value 0, outside the capital) until the rating pass (1e). Never a guessed rate, never a zero.
 * Old behaviour kept: with a rate for the day the receipt is exactly what it was (rated line, valued batch).
 */
describe.runIf(hasDb)('a receipt in a currency with no rate waits for the rate (real Postgres)', () => {
  let h: NonNullable<Awaited<ReturnType<typeof makeDb>>>;
  let today = '', wh = '', usd = '', syp = '', goods = '', country = '';
  const c = () => h.client;
  const user = 'test-user';
  const mk = async (name: string) => (await createItem(c(), { name, kind: 'MATERIAL' }, user)).id;
  const line = (amount: string, walletId: string, commission?: string) => ({ costTypeId: goods, amount, walletId, commission });
  const receive = (itemId: string, qty: string, lines: ReturnType<typeof line>[], over: Record<string, unknown> = {}) =>
    receiveBatch(c(), { itemId, warehouseId: wh, day: today, qty, costLines: lines, proofNote: 'بدون صورة — الفاتورة ورقية', ...over }, user);

  beforeAll(async () => {
    h = (await makeDb())!;
    today = await todayOf(c());
    country = (await c().country.create({ data: { code: 'XU', name: 'بلد بلا سعر', currencyCode: 'SYP', minorUnit: 0, timezone: 'UTC' } })).id;
    wh = (await c().warehouse.create({ data: { countryId: country, name: 'مخزن بلا سعر' } })).id;
    usd = (await createWallet(c(), { name: 'دولار', currencyCode: 'USD', kind: 'BANK', countryId: country, storeIds: [] }, user)).id;
    syp = (await createWallet(c(), { name: 'ليرة', currencyCode: 'SYP', kind: 'BANK', countryId: country, storeIds: [] }, user)).id;
    goods = (await c().costType.create({ data: { name: 'بضاعة بلا سعر', sortOrder: 90 } })).id;
  }, 60_000);
  afterAll(async () => h?.drop());

  it('OLD behaviour kept: a wallet in the base currency receives exactly as before', async () => {
    const b = await receive(await mk('قطع مسعّرة'), '10', [line('100', usd)]);
    expect(b.costPending).toBe(false);
    expect(b.valueBase.toString()).toBe('100');
    const row = await c().batchCostLine.findFirstOrThrow({ where: { batchId: b.id } });
    expect([row.rate?.toString(), row.amountBase?.toString()]).toEqual(['1', '100']);
  });

  it('NEW: no rate for the wallet currency — the receipt saves, the batch waits without a price, the wallet is true in its own currency', async () => {
    const item = await mk('قطع بالليرة');
    const b = await receive(item, '10', [line('5000', syp)]);
    expect(b.costPending).toBe(true);
    expect(b.valueBase.toString()).toBe('0'); // not a guess: nothing
    expect(b.qtyOnHand.toString()).toBe('10');
    const row = await c().batchCostLine.findFirstOrThrow({ where: { batchId: b.id } });
    expect([row.amount.toString(), row.currencyCode, row.rate, row.amountBase]).toEqual(['5000', 'SYP', null, null]);
    const lines = await c().journalLine.findMany({ where: { batchId: b.id }, orderBy: { pos: 'asc' } });
    expect(lines.map((l) => [l.account, l.amount.toString(), l.currencyCode, l.rate, l.amountBase])).toEqual([['STOCK_MATERIALS', '5000', 'SYP', null, null], ['WALLET', '-5000', 'SYP', null, null]]);
    expect(await walletBalance(c(), syp)).toEqual({ SYP: '-5000.000' });
    // what the owner sees: no unit cost, no value — «— بده سعر صرف» for the line
    const [view] = await batchesOfItem(c(), item, { withCost: true });
    expect([view!.costPending, view!.unitCost, view!.valueBase, view!.costLines![0]!.amountBase, view!.costLines![0]!.amount, view!.costLines![0]!.currencyCode]).toEqual([true, null, null, null, '5000.000', 'SYP']);
    // the totals say so (Fix 1d): the wallet total and the capital count the line
    expect((await totalsOf(c(), [syp])).needsRate).toEqual({ lines: 1, currencies: ['SYP'] });
    expect((await capitalOf(c(), { day: today })).needsRate?.currencies).toContain('SYP');
    // the stock of the batch is outside every cost figure: its RECEIPT move is value 0, and no capital row holds a base value for it
    const moves = await c().stockMove.findMany({ where: { batchId: b.id } });
    expect(moves.map((m) => [m.type, m.valueBase.toString()])).toEqual([['RECEIPT', '0']]);
    expect((await sumLines(c(), { account: 'STOCK_MATERIALS', batchId: b.id })).amountBase.toString()).toBe('0');
    expect((await sumLines(c(), { account: 'STOCK_MATERIALS', batchId: b.id })).needsRate).toEqual({ lines: 1, currencies: ['SYP'] });
  });

  it('a line with a commission waits the same way; a mixed receipt (one currency with a rate, one without) is refused whole — never half a price', async () => {
    const a = await receive(await mk('قطع بعمولة'), '4', [line('1000', syp, '50')]);
    const row = await c().batchCostLine.findFirstOrThrow({ where: { batchId: a.id } });
    expect([row.amountBase, row.commissionAmount?.toString(), row.commissionBase]).toEqual([null, '50', null]);
    const item = await mk('قطع مختلطة');
    const e = await receive(item, '4', [line('40', usd), line('2000', syp)]).then(() => null, (x: unknown) => x as Error);
    expect(String(e?.message)).toContain('SYP');
    expect(await c().batch.count({ where: { itemId: item } })).toBe(0); // nothing written
    // two lines in the same currency without a rate wait together
    const both = await receive(await mk('قطع بليرة مرتين'), '4', [line('1000', syp), line('200', syp)]);
    expect(both.costPending).toBe(true);
  });

  it('the database keeps the cost row written-once: one figure alone is refused; an unrated line may be rated ONCE, at exactly amount × rate; nothing else changes', async () => {
    const b = await receive(await mk('قطع للتسعير'), '4', [line('1000', syp, '50')]);
    const row = await c().batchCostLine.findFirstOrThrow({ where: { batchId: b.id } });
    const bad = (p: Promise<unknown>) => p.then(() => 'ok', (x: unknown) => String((x as Error).message));
    // only one of the two figures
    expect(await bad(c().$executeRaw`UPDATE batch_cost_line SET rate = 0.0001 WHERE id = ${row.id}`)).toMatch(/written once|rated_together/);
    // a wrong figure (not amount × rate)
    expect(await bad(c().$executeRaw`UPDATE batch_cost_line SET rate = 0.0001, "amountBase" = 1, "commissionBase" = 0.005 WHERE id = ${row.id}`)).toMatch(/written once/);
    // another column changed along with the rating
    expect(await bad(c().$executeRaw`UPDATE batch_cost_line SET rate = 0.0001, "amountBase" = 0.1, "commissionBase" = 0.005, amount = 999 WHERE id = ${row.id}`)).toMatch(/written once/);
    // a delete
    expect(await bad(c().$executeRaw`DELETE FROM batch_cost_line WHERE id = ${row.id}`)).toMatch(/written once/);
    // the right rating, once
    expect(await bad(c().$executeRaw`UPDATE batch_cost_line SET rate = 0.0001, "amountBase" = 0.1, "commissionBase" = 0.005 WHERE id = ${row.id}`)).toBe('ok');
    const rated = await c().batchCostLine.findUniqueOrThrow({ where: { id: row.id } });
    expect([rated.rate?.toString(), rated.amountBase?.toString(), rated.commissionBase?.toString()]).toEqual(['0.0001', '0.1', '0.005']);
    // never again
    expect(await bad(c().$executeRaw`UPDATE batch_cost_line SET rate = 0.0002, "amountBase" = 0.2, "commissionBase" = 0.01 WHERE id = ${row.id}`)).toMatch(/written once/);
  });

  it('an item with colours waits as a whole (each colour\'s move is value 0); an opening receipt stays rated and released', async () => {
    const item = await createItem(c(), { name: 'قميص بالليرة', kind: 'PRODUCT', hasVariants: true } as never, user);
    const v = await Promise.all(['أحمر', 'أزرق'].map((l) => addVariant(c(), item.id, l, [l], user)));
    const b = await receive(item.id, '10', [line('9000', syp)], { variants: [{ itemVariantId: v[0]!.id, qty: '6' }, { itemVariantId: v[1]!.id, qty: '4' }] });
    expect(b.costPending).toBe(true);
    const moves = await c().stockMove.findMany({ where: { batchId: b.id } });
    expect(moves.map((m) => m.valueBase.toString())).toEqual(['0', '0']);
    // opening: base currency, no wallet — rated and released exactly as before
    const o = await receiveBatch(c(), { itemId: await mk('قطع افتتاحية'), warehouseId: wh, day: today, qty: '5', costLines: [{ costTypeId: goods, amount: '50', walletId: '' }], opening: true, proofNote: 'بدون صورة — جرد ورقي قديم' }, user);
    expect([o.costPending, o.valueBase.toString()]).toEqual([false, '50']);
  });

  it('the database refuses a cost row with only one of the two figures', async () => {
    const b = await receive(await mk('قطع للفحص'), '2', [line('10', syp)]);
    const e = await c().$executeRaw`INSERT INTO batch_cost_line (id, "batchId", "costTypeId", amount, "currencyCode", rate, "amountBase", "appliesTo") VALUES (gen_random_uuid()::text, ${b.id}, ${goods}, 5, 'SYP', 0.0001, NULL, 'ALL_UNITS')`.then(() => null, (x: unknown) => String((x as Error).message));
    expect(e).toMatch(/rated_together|check/i);
  });

  it('a rate typed for the day first: the same wallet receives rated, as before', async () => {
    await setManualRate(c(), { day: today, code: 'SYP', rate: '0.0001', userId: null });
    const b = await receive(await mk('قطع بعد السعر'), '10', [line('5000', syp)]);
    expect(b.costPending).toBe(false);
    expect(b.valueBase.toString()).toBe('0.5');
  });

  it('a batch that waits for a rate takes no second price and no extra cost (it would be counted twice)', async () => {
    // EUR never had a rate in this database
    const eur = (await createWallet(c(), { name: 'يورو', currencyCode: 'EUR', kind: 'BANK', countryId: country, storeIds: [] }, user)).id;
    const b = await receive(await mk('قطع باليورو'), '5', [line('30', eur)]);
    expect(b.costPending).toBe(true);
    const refuse = async (p: Promise<unknown>) => expect(await p.then(() => null, (x: unknown) => String((x as Error).message))).toMatch(/.+/);
    await refuse(priceBatch(c(), { batchId: b.id, lines: [line('30', usd)], day: today }, user));
    await refuse(addCost(c(), { batchId: b.id, line: line('5', usd), day: today }, user));
  });

  it('the preview says it saves «بدون سعر» when asked to allow it, and keeps the old refusal sentence otherwise (transfers)', async () => {
    const eur = (await c().wallet.findFirstOrThrow({ where: { currencyCode: 'EUR' } })).id;
    const input = { qty: '5', day: today, costLines: [line('30', eur)] };
    const open = await previewReceipt(c(), { ...input, allowUnrated: true }, 'USD');
    expect(open.pendingRate).toContain('EUR');
    expect(open.missing).toBeNull();
    expect(open.unitCost).toBeNull();
    // a mixed receipt (one currency with a rate, one without) says the same refusal as the save
    const mixed = await previewReceipt(c(), { qty: '5', day: today, costLines: [line('30', eur), line('5', usd)], allowUnrated: true }, 'USD');
    expect(mixed.missing).toContain('EUR');
    const old = await previewReceipt(c(), input, 'USD');
    expect(old.missing).toContain('EUR');
    expect(old.pendingRate).toBeNull();
  });
});
