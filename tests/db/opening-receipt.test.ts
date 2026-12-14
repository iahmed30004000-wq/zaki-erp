import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { ledgerIsBalanced, sumLines } from '@/core/ledger/balance';
import { addVariant, createItem } from '@/core/items/items';
import { todayOf } from '@/core/rates/rates';
import { batchesOfItem } from '@/core/stock/figures';
import { receiveBatch, previewReceipt } from '@/core/stock/receive';
import { hasDb, makeDb } from '../helpers/tempdb';

vi.stubEnv('ENCRYPTION_KEY', 'ab'.repeat(32));

/**
 * «رصيد افتتاحي» on a receipt (owner, 14/12): goods paid for before the system enter with their own price, no wallet, nothing taken from any wallet.
 * `STOCK_* ← EQUITY_OPENING` in the base currency. The test deliberately has NO wallet and NO exchange rate of any currency but the base.
 */
describe.runIf(hasDb)('opening receipt: stock and capital rise by the price, no wallet (real Postgres)', () => {
  let h: NonNullable<Awaited<ReturnType<typeof makeDb>>>;
  let today = '', wh = '', goods = '', other = '';
  const c = () => h.client;
  const user = 'test-user';
  const refuse = async (p: Promise<unknown>, part: string) => {
    const e = await p.then(() => null, (x: unknown) => x as Error);
    expect(e, `expected a refusal containing «${part}»`).not.toBeNull();
    expect(String(e!.message)).toContain(part);
  };
  const open = (itemId: string, qty: string, lines: { costTypeId: string; amount: string; walletId: string; commission?: string }[], over: Record<string, unknown> = {}) =>
    receiveBatch(c(), { itemId, warehouseId: wh, day: today, qty, costLines: lines, opening: true, proofNote: 'بدون صورة — جرد ورقي قديم', ...over }, user);
  const mk = async (name: string, kind = 'MATERIAL') => (await createItem(c(), { name, kind: kind as 'MATERIAL' }, user)).id;

  beforeAll(async () => {
    h = (await makeDb())!;
    today = await todayOf(c());
    const country = (await c().country.create({ data: { code: 'XO', name: 'بلد الافتتاحي', currencyCode: 'USD', minorUnit: 2, timezone: 'UTC' } })).id;
    wh = (await c().warehouse.create({ data: { countryId: country, name: 'مخزن الافتتاحي' } })).id;
    goods = (await c().costType.create({ data: { name: 'بضاعة افتتاحية', sortOrder: 90 } })).id;
    other = (await c().costType.create({ data: { name: 'نوع موقوف', sortOrder: 91, isActive: false } })).id;
  }, 60_000);
  afterAll(async () => h?.drop());

  it('raises the stock and its value by the price, with no wallet in the system at all', async () => {
    expect(await c().wallet.count()).toBe(0);
    const item = await mk('قطع افتتاحية');
    const b = await open(item, '10', [{ costTypeId: goods, amount: '100', walletId: '' }]);
    expect(b.valueBase.toString()).toBe('100');
    expect(b.costPending).toBe(false);
    expect(b.qtyOnHand.toString()).toBe('10');
    const [row] = await batchesOfItem(c(), item, { withCost: true });
    expect(row!.unitCost).toBe('10.000000');
    // the entry is STOCK ← EQUITY_OPENING and carries no wallet line
    const lines = await c().journalLine.findMany({ where: { batchId: b.id }, orderBy: { pos: 'asc' } });
    expect(lines.map((l) => [l.account, l.amount.toString(), l.currencyCode, l.walletId])).toEqual([['STOCK_MATERIALS', '100', 'USD', null], ['EQUITY_OPENING', '-100', 'USD', null]]);
    const cost = await c().batchCostLine.findMany({ where: { batchId: b.id } });
    expect(cost.map((x) => [x.walletId, x.currencyCode, x.rate!.toString(), x.amountBase!.toString()])).toEqual([[null, 'USD', '1', '100']]);
    expect((await sumLines(c(), { account: 'STOCK_MATERIALS', batchId: b.id })).amountBase.toString()).toBe('100');
    expect((await ledgerIsBalanced(c())).ok).toBe(true);
  });

  it('a finished product goes to the finished-goods account; two lines add up', async () => {
    const item = await mk('منتج جاهز افتتاحي', 'PRODUCT');
    const b = await open(item, '4', [{ costTypeId: goods, amount: '30', walletId: '' }, { costTypeId: goods, amount: '10.5', walletId: '' }]);
    expect(b.valueBase.toString()).toBe('40.5');
    const lines = await c().journalLine.findMany({ where: { batchId: b.id, account: 'STOCK_FINISHED' } });
    expect(lines.map((l) => l.amount.toString()).sort()).toEqual(['10.5', '30']);
  });

  it('refuses a commission, «بدون سعر», no line, an inactive type and a missing price; a normal receipt still needs its wallet', async () => {
    const item = await mk('رفض الافتتاحي');
    await refuse(open(item, '1', [{ costTypeId: goods, amount: '5', walletId: '', commission: '1' }]), 'بلا عمولة');
    await refuse(open(item, '1', [{ costTypeId: goods, amount: '5', walletId: '' }], { noPrice: true }), 'لازم يكون له سعر');
    await refuse(open(item, '1', []), 'أضف كلفة');
    await refuse(open(item, '1', [{ costTypeId: other, amount: '5', walletId: '' }]), 'اختار نوع الكلفة');
    await refuse(open(item, '1', [{ costTypeId: goods, amount: '0', walletId: '' }]), 'مبلغ الكلفة لازم يكون أكبر من صفر');
    await refuse(receiveBatch(c(), { itemId: item, warehouseId: wh, day: today, qty: '1', costLines: [{ costTypeId: goods, amount: '5', walletId: '' }], proofNote: 'بدون صورة — جرد ورقي قديم' }, user), 'اختار المحفظة');
    expect(await c().batch.count({ where: { itemId: item } })).toBe(0); // every refusal rolled the whole receipt back
  });

  it('an item with colours: the quantities per colour, the batch value and the RECEIPT moves add up', async () => {
    const item = await createItem(c(), { name: 'قميص افتتاحي', kind: 'PRODUCT', hasVariants: true } as never, user);
    const v = await Promise.all(['أحمر', 'أزرق'].map((l) => addVariant(c(), item.id, l, [l], user)));
    const b = await open(item.id, '10', [{ costTypeId: goods, amount: '50', walletId: '' }], { variants: [{ itemVariantId: v[0]!.id, qty: '6' }, { itemVariantId: v[1]!.id, qty: '4' }] });
    expect(b.valueBase.toString()).toBe('50');
    expect((await c().batchVariantQty.findMany({ where: { batchId: b.id }, orderBy: { qtyIn: 'desc' } })).map((r) => r.qtyOnHand.toString())).toEqual(['6', '4']);
    const moves = await c().stockMove.findMany({ where: { batchId: b.id, type: 'RECEIPT' } });
    expect(moves.map((m) => m.valueBase.toString()).sort()).toEqual(['20', '30']);
    expect((await ledgerIsBalanced(c())).ok).toBe(true);
  });

  it('the preview of an opening receipt is the price itself, without a rate', async () => {
    const p = await previewReceipt(c(), { qty: '4', day: today, costLines: [{ costTypeId: goods, amount: '30', walletId: '' }], opening: true }, 'USD');
    expect(p.missing).toBeNull();
    expect(p.total).toBe('30.000000');
    expect(p.unitCost).toBe('7.500000');
    // a stopped cost type or a commission is told in the preview, as the save would refuse it
    await refuse(previewReceipt(c(), { qty: '4', day: today, costLines: [{ costTypeId: other, amount: '30', walletId: '' }], opening: true }, 'USD'), 'اختار نوع الكلفة');
    await refuse(previewReceipt(c(), { qty: '4', day: today, costLines: [{ costTypeId: goods, amount: '30', walletId: '', commission: '2' }], opening: true }, 'USD'), 'بلا عمولة');
  });

  it('the audit says it was an opening receipt', async () => {
    const item = await mk('تدقيق الافتتاحي');
    const b = await open(item, '2', [{ costTypeId: goods, amount: '8', walletId: '' }]);
    const log = await c().auditLog.findFirst({ where: { entityId: b.id, action: 'batch.receive' } });
    expect(JSON.stringify(log?.after)).toContain('"opening":true');
  });
});
