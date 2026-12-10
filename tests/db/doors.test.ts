import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { COST_MARK, createToken, doorAccess, hashKey, listTokens, revokeToken, TokenError } from '@/core/doors/auth';
import { capitalOf } from '@/core/capital/capital';
import { defaultUnitId } from '@/core/items/items';
import { registerLinkHandlers } from '@/core/links/handlers';
import { processInbox, receive } from '@/core/links/inbox';
import { realProfit } from '@/core/profit/real';
import { setManualRate, todayOf } from '@/core/rates/rates';
import { putSecret } from '@/core/settings/settings';
import { receiveBatch } from '@/core/stock/receive';
import { createWallet } from '@/core/wallets/wallets';
import { PII_KEY, contract, keysOf } from '../helpers/contracts';
import { hasDb, makeDb } from '../helpers/tempdb';

vi.stubEnv('ENCRYPTION_KEY', 'ab'.repeat(32));
const holder = vi.hoisted(() => ({ client: null as unknown }));
// The routes read the one `db` of the app; here it is the throw-away database of this file.
vi.mock('@/core/db', () => ({ get db() { return holder.client; } }));

describe.runIf(hasDb)('the doors of S18, through their real route handlers (real Postgres)', () => {
  let h: NonNullable<Awaited<ReturnType<typeof makeDb>>>;
  let today = '';
  let goods = '', wA = '', usd = '';
  let keyCosts = '', keyPlain = '', keyCommandNoCosts = '';
  const c = () => h.client;
  const user = 'test-user';
  const call = async (route: { GET: (r: Request) => Promise<Response> }, path: string, key?: string) =>
    route.GET(new Request(`http://erp.test${path}`, { headers: key ? { authorization: `Bearer ${key}` } : {} }));
  let seq = 0;
  const feed = async (type: string, data: Record<string, unknown>) => {
    seq++;
    await receive(c(), 'DOR', [{ seq, type, key: `dor:${type}:${seq}`, data }]);
    expect((await processInbox(c(), 'DOR')).stopped).toBe('NOTHING');
  };

  beforeAll(async () => {
    h = (await makeDb())!;
    holder.client = h.client;
    registerLinkHandlers();
    today = await todayOf(c());
    const ctry = (await c().country.create({ data: { code: 'XD', name: 'بلد الأبواب', currencyCode: 'USD', minorUnit: 2, timezone: 'UTC' } })).id;
    wA = (await c().warehouse.create({ data: { id: 'wh-dr-a', countryId: ctry, name: 'مخزن الأبواب' } })).id;
    await c().storeMirror.create({ data: { id: 'store-dr-a', source: 'OMS', name: 'متجر الأبواب', countryId: ctry, currencyCode: 'USD', status: 'ACTIVE' } });
    const unitId = await defaultUnitId(c());
    await c().item.create({ data: { id: 'item-dr-1', sku: 'DR-1', name: 'منتج الأبواب', kind: 'PRODUCT', sourcing: 'READY', unitId } });
    await c().item.create({ data: { id: 'item-dr-m', sku: 'DR-M', name: 'مادة الأبواب', kind: 'MATERIAL', sourcing: 'READY', unitId } });
    await c().productLink.create({ data: { itemId: 'item-dr-1', omsProductId: 'p-dr', omsStoreId: 'store-dr-a', linkedBy: 'MANUAL' } });
    usd = (await createWallet(c(), { name: 'بنك الأبواب', currencyCode: 'USD', kind: 'BANK', countryId: ctry, storeIds: [] }, user)).id;
    goods = (await c().costType.create({ data: { name: 'بضاعة الأبواب', sortOrder: 91 } })).id;
    await setManualRate(c(), { code: 'XAA', day: today, rate: '1', userId: user });
    await receiveBatch(c(), { itemId: 'item-dr-1', warehouseId: wA, day: today, qty: '20', costLines: [{ costTypeId: goods, amount: '20', walletId: usd }], proofNote: 'فاتورة ورقية' }, user);
    await feed('stock.shipped', { order_id: 'ord-dr', order_number: 'D1', store_id: 'store-dr-a', order_item_id: 'oi-dr', warehouse_id: wA, item_key: 'item-dr-1', variant_key: '', qty: 4, counter_seq: 1 });
    await feed('stock.delivered', { order_id: 'ord-dr', order_number: 'D1', store_id: 'store-dr-a', order_item_id: 'oi-dr', warehouse_id: wA, item_key: 'item-dr-1', variant_key: '', qty: 4, counter_seq: 2 });
    await feed('statement.matched', { statement_id: 'stm-dr', store_id: 'store-dr-a', courier_code: 'C1', courier_name: 'شركة شحن', currency: 'USD', total: '12.000', orders: [{ order_id: 'ord-dr', collected: '14.000', courier_fee: '2.000', lines: [{ order_item_id: 'oi-dr', item_key: 'item-dr-1', variant_key: '', delivered_pieces: 4 }] }] });
    await c().assemblyOrder.create({ data: { number: 'AO-DR-1', productItemId: 'item-dr-1', warehouseId: wA, plannedQty: '10', openedById: user } });

    keyCosts = (await createToken(c(), { name: 'مفتاح بالأسعار', system: 'COMMAND', scopes: ['command.read', 'mediabuyer.read', 'workspace.read'], withCosts: true, makerHasCosts: true }, user)).key;
    keyPlain = (await createToken(c(), { name: 'مفتاح بلا أسعار', system: 'WORKSPACE', scopes: ['workspace.read'], withCosts: false, makerHasCosts: false }, user)).key;
    keyCommandNoCosts = (await createToken(c(), { name: 'مفتاح أرقام', system: 'COMMAND', scopes: ['command.read'], withCosts: true, makerHasCosts: true }, user)).key;
  }, 90_000);
  afterAll(async () => h?.drop());

  it('a key is shown once and kept only as a hash; a key with no scope, a wrong one and a revoked one are refused alike', async () => {
    const rows = await c().systemToken.findMany();
    expect(JSON.stringify(rows)).not.toContain(keyCosts);
    expect(rows.find((r) => r.tokenHash === hashKey(keyCosts))).toBeTruthy();
    const snap = await import('@/app/api/v1/command/snapshot/route');
    for (const key of [undefined, 'wrong-key', keyPlain]) {
      const r = await call(snap, '/api/v1/command/snapshot', key);
      expect(r.status).toBe(401);
      expect(await r.json()).toEqual({ code: 'auth.bad_key' });
    }
    const t = await createToken(c(), { name: 'مفتاح سيُلغى', system: 'COMMAND', scopes: ['command.read'], withCosts: true, makerHasCosts: true }, user);
    expect((await call(snap, '/api/v1/command/snapshot', t.key)).status).toBe(200);
    await revokeToken(c(), (await c().systemToken.findFirstOrThrow({ where: { name: 'مفتاح سيُلغى' } })).id, user);
    expect((await call(snap, '/api/v1/command/snapshot', t.key)).status).toBe(401);
    expect((await listTokens(c())).find((x) => x.name === 'مفتاح سيُلغى')!.revoked).toBe(true);
    const audits = await c().auditLog.findMany({ where: { entity: 'SystemToken' } });
    expect(JSON.stringify(audits)).not.toContain(t.key);
  });

  it('only a maker with the cost key can give money scopes or the cost mark; a name is used once', async () => {
    await expect(createToken(c(), { name: 'x1', system: 'COMMAND', scopes: ['command.read'], withCosts: false, makerHasCosts: false }, user)).rejects.toMatchObject({ code: 'costs.forbidden' });
    await expect(createToken(c(), { name: 'x2', system: 'WORKSPACE', scopes: ['workspace.read'], withCosts: true, makerHasCosts: false }, user)).rejects.toMatchObject({ code: 'costs.forbidden' });
    await expect(createToken(c(), { name: 'مفتاح بلا أسعار', system: 'WORKSPACE', scopes: ['workspace.read'], withCosts: false, makerHasCosts: true }, user)).rejects.toBeInstanceOf(TokenError);
    await expect(createToken(c(), { name: 'x3', system: 'WORKSPACE', scopes: ['nope.read'], withCosts: false, makerHasCosts: true }, user)).rejects.toMatchObject({ code: 'scope.unknown' });
    const row = await c().systemToken.findFirstOrThrow({ where: { name: 'مفتاح بلا أسعار' } });
    expect(row.scopes).not.toContain(COST_MARK);
  });

  it('the older sealed key still opens its store door, and never carries the cost mark', async () => {
    await putSecret(c(), 'door.oms.read', 'test-sealed-door-key-0001', user);
    const req = (k: string) => new Request('http://erp.test/x', { headers: { authorization: `Bearer ${k}` } });
    expect(await doorAccess(c(), req('test-sealed-door-key-0001'), 'oms.read')).toEqual({ ok: true, costs: false });
    expect((await doorAccess(c(), req('test-sealed-door-key-0001'), 'command.read')).ok).toBe(false);
  });

  it('the command snapshot validates its schema and agrees with the capital and profit screens', async () => {
    const snap = await import('@/app/api/v1/command/snapshot/route');
    const r = await call(snap, '/api/v1/command/snapshot', keyCosts);
    expect(r.status).toBe(200);
    const body = await r.json();
    const k = contract('erp-command.v1');
    expect(k.check('snapshot', body)).toBeNull();
    const cap = await capitalOf(c(), { day: today });
    expect(body.data.capital.total).toBe(cap.total);
    expect(body.data.profit.real).toBe((await realProfit(c(), body.range)).real);
    expect(body.data.profit.by_item.map((n: { id: string }) => n.id)).toContain('item-dr-1');
    expect(keysOf(body).filter((x) => PII_KEY.test(x))).toEqual([]);
    expect((await call(snap, '/api/v1/command/snapshot?from=2026-02-30x&to=2026-03-01', keyCosts)).status).toBe(400);
    // the sealed key has no cost mark: the numbers are not for it
    await putSecret(c(), 'door.command.read', 'test-sealed-command-key-01', user);
    expect((await call(snap, '/api/v1/command/snapshot', 'test-sealed-command-key-01')).status).toBe(403);
    expect(keyCommandNoCosts).toBeTruthy();
  });

  it('the economics door gives each product its cost, stock, days, ads and profit per piece, a page at a time', async () => {
    const door = await import('@/app/api/v1/items/economics/route');
    const body = await (await call(door, '/api/v1/items/economics', keyCosts)).json();
    expect(contract('erp-mediabuyer.v1').check('items-economics', body)).toBeNull();
    const row = body.data.items.find((i: { code: string }) => i.code === 'DR-1');
    expect(row).toMatchObject({ delivered_30d: '4.000', stock_units: '16.000', unit_cost_base: '1.000', ad_spend_approved_30d: '0.000' });
    expect(row.profit_per_piece_30d).toBe('2.000'); // (12 − 4) / 4
    expect(row.stock_days).toBe('120.0'); // 16 pieces, 4 in 30 days
    expect(body.data.items.find((i: { code: string }) => i.code === 'DR-M')).toBeUndefined(); // a material is not sold
    const page = await (await call(door, '/api/v1/items/economics?limit=1', keyCosts)).json();
    expect(page.data.items).toHaveLength(1);
    expect(page.data.next_cursor).toBeNull();
    expect((await call(door, '/api/v1/items/economics', keyPlain)).status).toBe(401);
  });

  it('the workspace doors: quantities for any key, prices only for a key made by a holder of the cost key', async () => {
    const stock = await import('@/app/api/v1/workspace/stock/route');
    const asm = await import('@/app/api/v1/workspace/assembly-orders/route');
    const k = contract('erp-workspace.v1');
    const plain = await (await call(stock, '/api/v1/workspace/stock', keyPlain)).json();
    expect(k.check('stock', plain)).toBeNull();
    const text = JSON.stringify(plain);
    expect(text).not.toMatch(/value_base|unit_cost_base|total_cost_base/);
    const item = plain.data.items.find((i: { code: string }) => i.code === 'DR-1');
    expect(item.on_hand).toBe('16.000');
    expect(item.batches[0]).toMatchObject({ qty_on_hand: '16.000' });
    const rich = await (await call(stock, '/api/v1/workspace/stock', keyCosts)).json();
    expect(k.check('stock', rich)).toBeNull();
    expect(rich.data.items.find((i: { code: string }) => i.code === 'DR-1')).toMatchObject({ value_base: '16.000' });
    const a = await (await call(asm, '/api/v1/workspace/assembly-orders', keyPlain)).json();
    expect(k.check('assembly-orders', a)).toBeNull();
    expect(JSON.stringify(a)).not.toMatch(/cost/);
    expect(a.data.items[0]).toMatchObject({ number: 'AO-DR-1', state: 'OPEN', planned_qty: '10.000' });
    expect(a.data.items[0].url).toMatch(/^\/stock\/assembly\/.+/);
    const rich2 = await (await call(asm, '/api/v1/workspace/assembly-orders', keyCosts)).json();
    expect(rich2.data.items[0].total_cost_base).toBe('0.000');
    expect((await (await call(asm, '/api/v1/workspace/assembly-orders?state=DONE', keyPlain)).json()).data.items).toEqual([]);
    expect((await call(asm, '/api/v1/workspace/assembly-orders?state=WHATEVER', keyPlain)).status).toBe(400);
    expect(keysOf([plain, a]).filter((x) => PII_KEY.test(x))).toEqual([]);
  });

  it('nothing on a read path writes to the books (only the key\'s «آخر استعمال»)', async () => {
    const snap = await import('@/app/api/v1/command/snapshot/route');
    const stock = await import('@/app/api/v1/workspace/stock/route');
    const counts = async () => [await c().journalEntry.count(), await c().journalLine.count(), await c().batch.count(), await c().stockMove.count(), await c().outbox.count(), await c().auditLog.count(), await c().setting.count(), await c().expense.count(), await c().assemblyOrder.count()];
    const before = await counts();
    await call(snap, '/api/v1/command/snapshot', keyCosts);
    await call(stock, '/api/v1/workspace/stock', keyCosts);
    expect(await counts()).toEqual(before);
    expect((await c().systemToken.findFirstOrThrow({ where: { tokenHash: hashKey(keyCosts) } })).lastUsedAt).not.toBeNull();
  });
});
