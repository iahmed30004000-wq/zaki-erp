import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createFakeOms } from '../../tools/fake-oms/oms';
import { createFakeWorkspace } from '../../tools/fake-workspace/workspace';
import { defaultUnitId } from '@/core/items/items';
import { OMS, WORKSPACE } from '@/core/links/contract';
import { deliverOutbox } from '@/core/links/outbox';
import { syncRestock } from '@/core/links/oms/restock';
import { sign } from '@/core/links/signature';
import { saveLink } from '@/core/links/state';
import { ApprovalError, dismissDraft, draftAmount, readApproval, saveDraft } from '@/core/links/workspace/approved-request';
import { sweepCards } from '@/core/links/workspace/cards';
import { sweepTasks } from '@/core/links/workspace/tasks';
import { setManualRate, todayOf } from '@/core/rates/rates';
import { receiveBatch } from '@/core/stock/receive';
import { setSetting } from '@/core/settings/settings';
import { createWallet } from '@/core/wallets/wallets';
import { hasDb, makeDb } from '../helpers/tempdb';

vi.stubEnv('ENCRYPTION_KEY', 'ab'.repeat(32));
const holder = vi.hoisted(() => ({ client: null as unknown }));
vi.mock('@/core/db', () => ({ get db() { return holder.client; } }));

const WS_KEY = 'test-fake-workspace-key-0001';
const WS_SIGNING = 'test-fake-workspace-signing-01';
const ws = createFakeWorkspace({ key: WS_KEY });
const oms = createFakeOms({ key: 'test-fake-oms-key-ABCD1234' });
// one `fetch` for both stand-ins, told apart by their port
vi.stubGlobal('fetch', (input: RequestInfo | URL, init?: RequestInit) => (String(input instanceof Request ? input.url : input).includes(':4011') ? ws.fetch(input, init) : oms.fetch(input, init)));

describe.runIf(hasDb)('the task-system link and the restock date, from the ERP\'s side (real Postgres, stand-ins)', () => {
  let h: NonNullable<Awaited<ReturnType<typeof makeDb>>>;
  let today = '';
  let wA = '', wB = '', usd = '', goods = '', ctry = '';
  const c = () => h.client;
  const user = 'test-user';
  const deliver = () => deliverOutbox(c(), WORKSPACE);
  const post = async (raw: string, o: { ts?: string; secret?: string } = {}) => {
    const route = await import('@/app/api/hooks/workspace/route');
    const ts = o.ts ?? String(Math.floor(Date.now() / 1000));
    return route.POST(new Request('http://erp.test/api/hooks/workspace', { method: 'POST', headers: { 'x-zaki-timestamp': ts, 'x-zaki-signature': sign(o.secret ?? WS_SIGNING, ts, raw) }, body: raw }));
  };
  const approval = (id: string, extra: Record<string, unknown> = {}) => JSON.stringify({ event: 'approval.approved', data: { request_id: id, purpose: 'expense', amount_minor: 12500, currency: 'USD', box: 'الصندوق الأول', decided_at: Math.floor(Date.now() / 1000), ...extra } });

  beforeAll(async () => {
    h = (await makeDb())!;
    holder.client = h.client;
    today = await todayOf(c());
    ctry = (await c().country.create({ data: { code: 'XW', name: 'بلد المهام', currencyCode: 'USD', minorUnit: 2, timezone: 'UTC' } })).id;
    wA = (await c().warehouse.create({ data: { id: 'wh-ws-a', countryId: ctry, name: 'مخزن المهام أ' } })).id;
    wB = (await c().warehouse.create({ data: { id: 'wh-ws-b', countryId: ctry, name: 'مخزن المهام ب' } })).id;
    const unitId = await defaultUnitId(c());
    await c().item.create({ data: { id: 'item-ws-1', sku: 'WS-1', name: 'منتج المهام', kind: 'PRODUCT', sourcing: 'READY', unitId } });
    await c().item.create({ data: { id: 'item-ws-m', sku: 'WS-M', name: 'مادة المهام', kind: 'MATERIAL', sourcing: 'READY', unitId } });
    await c().productLink.create({ data: { itemId: 'item-ws-1', omsProductId: 'p-ws', omsStoreId: 'store-ws', linkedBy: 'MANUAL' } });
    usd = (await createWallet(c(), { name: 'محفظة المهام', currencyCode: 'USD', kind: 'BANK', countryId: ctry, storeIds: [] }, user)).id;
    goods = (await c().costType.create({ data: { name: 'بضاعة المهام', sortOrder: 92 } })).id;
    await setManualRate(c(), { code: 'XAA', day: today, rate: '1', userId: user });
    await c().expenseType.create({ data: { name: 'مصروف المهام', group: 'ثابتة', defaultLevel: 'GENERAL', defaultSplit: 'EQUAL' } });
    await saveLink(c(), WORKSPACE, { url: 'http://127.0.0.1:4011', key: WS_KEY, signing: WS_SIGNING, enabled: true }, user);
    await saveLink(c(), OMS, { url: 'http://127.0.0.1:4010', key: 'test-fake-oms-key-ABCD1234', enabled: true }, user);
  }, 90_000);
  afterAll(async () => h?.drop());

  it('every client is off until it is switched on: nothing is written', async () => {
    await c().transfer.create({ data: { number: 'T-WS-0', fromWarehouseId: wA, toWarehouseId: wB, status: 'SENT', createdById: user } });
    expect(await sweepTasks(c())).toBe(0);
    expect(await sweepCards(c())).toBe(0);
    expect(await syncRestock(c())).toBe(0);
    expect(await c().outbox.count({ where: { target: WORKSPACE } })).toBe(0);
  });

  it('a transfer on the road opens exactly one task, also after retries and a second sweep', async () => {
    await setSetting(c(), 'workspace.tasksOn', true, user);
    expect(await sweepTasks(c())).toBeGreaterThanOrEqual(0);
    expect(await c().outbox.count({ where: { target: WORKSPACE } })).toBe(0); // no board yet: it waits quietly
    await setSetting(c(), 'workspace.boards', JSON.stringify({ [wB]: 'board-1', default: 'board-2' }), user);
    await sweepTasks(c());
    const sent = await c().outbox.findMany({ where: { target: WORKSPACE } });
    expect(sent.filter((m) => (m.body as { title: string }).title === 'استلم نقل T-WS-0')).toHaveLength(1);
    // the stand-in is down: the first delivery fails, the message stays, the retry lands once
    ws.setOutage(true);
    expect((await deliverOutbox(c(), WORKSPACE, { now: new Date() })).failed).toBeGreaterThan(0);
    ws.setOutage(false);
    await c().outbox.updateMany({ where: { target: WORKSPACE, status: 'PENDING' }, data: { nextAttemptAt: new Date(0) } });
    await deliver();
    await sweepTasks(c());
    await deliver();
    const tasks = ws.tasks().filter((t) => t.title === 'استلم نقل T-WS-0');
    expect(tasks).toHaveLength(1);
    expect(tasks[0]).toMatchObject({ boardId: 'board-1', priority: 'HIGH' });
    // the same key and body delivered twice (a lost answer) creates nothing the second time
    const m = sent.find((x) => (x.body as { title: string }).title === 'استلم نقل T-WS-0')!;
    const again = await ws.fetch('http://127.0.0.1:4011/api/v1/tasks', { method: 'POST', headers: { authorization: `Bearer ${WS_KEY}`, 'idempotency-key': m.key, 'content-type': 'application/json' }, body: JSON.stringify(m.body) });
    expect(again.headers.get('idempotent-replayed')).toBe('true');
    expect(ws.tasks().filter((t) => t.title === 'استلم نقل T-WS-0')).toHaveLength(1);
  });

  it('a difference, a damage waiting, a low item and a periodic count each open their own task, once', async () => {
    const run = await c().reconRun.create({ data: { status: 'DIFFS', checked: 1, diffs: 1 } });
    await c().reconDiff.create({ data: { runId: run.id, warehouseId: wA, itemId: 'item-ws-1', field: 'onHand', erpValue: '10', omsValue: '8' } });
    const reason = await c().damageReason.findFirstOrThrow();
    await c().damageOrder.create({ data: { number: 'D-WS-1', targetKind: 'MATERIAL', warehouseId: wA, itemId: 'item-ws-m', qty: '1', reasonId: reason.id, requestedById: user } });
    await c().itemAlert.create({ data: { itemId: 'item-ws-m', level: '5' } }); // the material has none on hand: under its level
    await sweepTasks(c());
    await deliver();
    const titles = ws.tasks().map((t) => t.title);
    expect(titles).toContain('فرق مطابقة: منتج المهام 2.000');
    expect(titles).toContain('إتلاف بانتظار اعتمادك D-WS-1');
    expect(titles).toContain('مادة قرّبت تخلص: مادة المهام');
    for (const w of ['مخزن المهام أ', 'مخزن المهام ب']) expect(titles.filter((t) => t === `جرد دوري — ${w}`)).toHaveLength(1);
    const n = ws.tasks().length;
    await sweepTasks(c());
    await deliver();
    expect(ws.tasks()).toHaveLength(n); // nothing opened twice
    // back over its level, then under it again: a new task
    await receiveBatch(c(), { itemId: 'item-ws-m', warehouseId: wA, day: today, qty: '10', costLines: [{ costTypeId: goods, amount: '10', walletId: usd }], proofNote: 'فاتورة ورقية' }, user);
    await sweepTasks(c());
    expect((await c().itemAlert.findUniqueOrThrow({ where: { itemId: 'item-ws-m' } })).taskOpenAt).toBeNull();
    for (const t of ws.tasks()) expect(JSON.stringify(t)).not.toMatch(/phone|customer|address/i);
  });

  it('cards: one per finished document, only with the switch and a topic', async () => {
    await c().transfer.create({ data: { number: 'T-WS-1', fromWarehouseId: wA, toWarehouseId: wB, status: 'RECEIVED', createdById: user } });
    await setSetting(c(), 'workspace.cardsOn', true, user);
    expect(await sweepCards(c())).toBe(0); // no topic yet
    await setSetting(c(), 'workspace.cardsTopic', 'reports', user);
    expect(await sweepCards(c())).toBe(1);
    expect(await sweepCards(c())).toBe(0);
    await deliver();
    expect(ws.cards()).toHaveLength(1);
    expect(ws.cards()[0]).toMatchObject({ topicKey: 'reports', card: { title: 'وصل النقل T-WS-1', status: 'ok' } });
  });

  it('an approved request: a bad signature is refused; a good one opens ONE draft and moves no wallet; a repeat opens nothing', async () => {
    const books = async () => [await c().journalEntry.count(), await c().expense.count()];
    await setSetting(c(), 'workspace.approvalsOn', true, user);
    const before = await books();
    expect((await post(approval('req-1'), { secret: 'wrong' })).status).toBe(401);
    expect(await c().expenseDraft.count()).toBe(0);
    await setSetting(c(), 'workspace.boxWallets', 'الصندوق الأول = محفظة المهام\nصندوق بلا محفظة = غير موجودة', user);
    const ok = await post(approval('req-1'));
    expect(ok.status).toBe(201);
    expect((await post(approval('req-1'))).status).toBe(200);
    expect(await c().expenseDraft.count()).toBe(1);
    expect(await books()).toEqual(before); // no wallet moved, no entry
    const d = await c().expenseDraft.findUniqueOrThrow({ where: { requestId: 'req-1' } });
    expect(d).toMatchObject({ status: 'OPEN', walletId: usd, currencyCode: 'USD', purpose: 'expense' });
    expect(await draftAmount(c(), d)).toBe('125.00');
    // a box with no wallet waits with none; a timestamp in milliseconds is as good as seconds; a bad body is refused
    expect((await post(approval('req-2', { box: 'صندوق بلا محفظة' }), { ts: String(Date.now()) })).status).toBe(201);
    expect((await c().expenseDraft.findUniqueOrThrow({ where: { requestId: 'req-2' } })).walletId).toBeNull();
    expect((await post(approval('req-3', { amount_minor: -5 }))).status).toBe(422);
    expect((await post(approval('req-4'), { ts: String(Math.floor(Date.now() / 1000) - 3600) })).status).toBe(401); // a stale one
    expect(() => readApproval({ event: 'approval.approved', data: {} })).toThrow(ApprovalError);
    expect((await post(approval('req-5', { purpose: 'free text from somebody' }))).status).toBe(422); // a word of the contract, never free text
    // a request for a transfer is a draft that only reminds; it cannot be saved as an expense
    expect((await post(approval('req-tr', { purpose: 'transfer' }))).status).toBe(201);
    const tr = await c().expenseDraft.findUniqueOrThrow({ where: { requestId: 'req-tr' } });
    const type0 = await c().expenseType.findUniqueOrThrow({ where: { name: 'مصروف المهام' } });
    await expect(saveDraft(c(), tr.id, { expenseTypeId: type0.id, amount: '1', walletId: usd, level: 'GENERAL', method: 'EQUAL', day: today }, user)).rejects.toMatchObject({ code: 'draft.not_expense' });
    await dismissDraft(c(), tr.id, user);
  });

  it('the switch off answers «not found» even to a good signature', async () => {
    await setSetting(c(), 'workspace.approvalsOn', false, user);
    expect((await post(approval('req-off'))).status).toBe(404);
    expect(await c().expenseDraft.count({ where: { requestId: 'req-off' } })).toBe(0);
    await setSetting(c(), 'workspace.approvalsOn', true, user);
  });

  it('saving the draft posts ONE expense marked as coming from the task system, once; a dismissed draft posts nothing', async () => {
    const d = await c().expenseDraft.findUniqueOrThrow({ where: { requestId: 'req-1' } });
    const type = await c().expenseType.findUniqueOrThrow({ where: { name: 'مصروف المهام' } });
    const input = { expenseTypeId: type.id, amount: '125.00', walletId: usd, level: 'GENERAL', method: 'EQUAL', day: today, note: '' };
    const before = await c().expense.count();
    const e = await saveDraft(c(), d.id, input, user);
    expect(e).toMatchObject({ source: 'TEAM', sourceRef: 'req-1' });
    expect(e.note).toContain('من طلب بتيم ذكي — طلب مصروف');
    const again = await saveDraft(c(), d.id, input, user);
    expect(again.id).toBe(e.id);
    expect(await c().expense.count()).toBe(before + 1);
    expect(await c().expenseDraft.findUniqueOrThrow({ where: { id: d.id } })).toMatchObject({ status: 'SAVED', expenseId: e.id });
    const d2 = await c().expenseDraft.findUniqueOrThrow({ where: { requestId: 'req-2' } });
    await dismissDraft(c(), d2.id, user);
    await expect(saveDraft(c(), d2.id, input, user)).rejects.toMatchObject({ code: 'draft.closed' });
    expect(await c().expense.count()).toBe(before + 1);
  });

  it('the restock date is written when an order opens for an out-of-stock product, sent once, and cleared when the goods land', async () => {
    await setSetting(c(), 'restock.on', true, user);
    await setSetting(c(), 'restock.leadDays', 3, user);
    expect(await syncRestock(c())).toBe(0); // no open order yet
    await c().assemblyOrder.create({ data: { number: 'AO-WS-1', productItemId: 'item-ws-1', warehouseId: wA, plannedQty: '12', openedById: user } });
    expect(await syncRestock(c())).toBe(1);
    expect(await syncRestock(c())).toBe(0); // nothing changed, nothing sent
    await deliverOutbox(c(), OMS);
    const want = new Date(Date.now() + 3 * 86_400_000).toISOString().slice(0, 10);
    const sent = oms.received().restock.at(-1) as { items: { product_id: string; expected_on: string | null; expected_qty: number | null }[] };
    expect(sent.items).toEqual([{ product_id: 'p-ws', expected_on: want, expected_qty: 12 }]);
    // the goods land: a batch comes in, the order is done
    await receiveBatch(c(), { itemId: 'item-ws-1', warehouseId: wA, day: today, qty: '12', costLines: [{ costTypeId: goods, amount: '12', walletId: usd }], proofNote: 'فاتورة ورقية' }, user);
    await c().assemblyOrder.update({ where: { number: 'AO-WS-1' }, data: { status: 'DONE', finishedAt: new Date() } });
    expect(await syncRestock(c())).toBe(1);
    await deliverOutbox(c(), OMS);
    expect((oms.received().restock.at(-1) as { items: unknown[] }).items).toEqual([{ product_id: 'p-ws', expected_on: null, expected_qty: null }]);
    expect(await syncRestock(c())).toBe(0);
  });
});
