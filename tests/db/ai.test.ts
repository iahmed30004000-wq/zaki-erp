import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { ask } from '@/core/ai/assistant';
import { NoProviderError, runChain } from '@/core/ai/chain';
import { monthOf, listProviders, moveProvider, saveProvider } from '@/core/ai/providers';
import { runTool } from '@/core/ai/tools';
import { capitalOf } from '@/core/capital/capital';
import { createToken } from '@/core/doors/auth';
import { createExpense } from '@/core/expenses/expenses';
import { defaultUnitId } from '@/core/items/items';
import { approveProposal, rejectProposal } from '@/core/proposals/execute';
import { createProposal } from '@/core/proposals/create';
import { ProposalError } from '@/core/proposals/kinds';
import { executionStopped, setExecutionStopped } from '@/core/proposals/kill-switch';
import { undoProposal } from '@/core/proposals/undo';
import { listProposals } from '@/core/proposals/view';
import { todayOf } from '@/core/rates/rates';
import { putSecret, secretStatus } from '@/core/settings/settings';
import { receiveBatch } from '@/core/stock/receive';
import { createWallet } from '@/core/wallets/wallets';
import { hasDb, makeDb } from '../helpers/tempdb';

vi.stubEnv('ENCRYPTION_KEY', 'ab'.repeat(32));
const holder = vi.hoisted(() => ({ client: null as unknown }));
vi.mock('@/core/db', () => ({ get db() { return holder.client; } }));

const OWNER = { id: 'ai-owner', permissions: new Set(['proposals.decide', 'transfers.send', 'batches.receive', 'ads.approve', 'expenses.void', 'counts.approve', 'links.manage']) };
const PHONE_LIKE = ['079', '1234567'].join('');
const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status });

describe.runIf(hasDb)('the assistant, the providers and the proposals of S19 (real Postgres, stand-in providers)', () => {
  let h: NonNullable<Awaited<ReturnType<typeof makeDb>>>;
  const c = () => h.client;
  let today = '', wA = '', wB = '', wallet = '', goods = '';
  const user = 'ai-user';

  beforeAll(async () => {
    h = (await makeDb())!;
    holder.client = h.client;
    today = await todayOf(c());
    const ctry = (await c().country.create({ data: { code: 'XA', name: 'بلد الذكاء', currencyCode: 'USD', minorUnit: 2, timezone: 'UTC' } })).id;
    wA = (await c().warehouse.create({ data: { id: 'wh-ai-a', countryId: ctry, name: 'مخزن الذكاء الأول' } })).id;
    wB = (await c().warehouse.create({ data: { id: 'wh-ai-b', countryId: ctry, name: 'مخزن الذكاء الثاني' } })).id;
    const unitId = await defaultUnitId(c());
    await c().item.create({ data: { id: 'item-ai-1', sku: 'AI-1', name: 'منتج الذكاء', kind: 'PRODUCT', sourcing: 'READY', unitId } });
    await c().item.create({ data: { id: 'item-ai-m', sku: 'AI-M', name: 'مادة الذكاء', kind: 'MATERIAL', sourcing: 'READY', unitId } });
    wallet = (await createWallet(c(), { name: 'بنك الذكاء', currencyCode: 'USD', kind: 'BANK', countryId: ctry, storeIds: [] }, user)).id;
    goods = (await c().costType.create({ data: { name: 'بضاعة الذكاء', sortOrder: 92 } })).id;
    await receiveBatch(c(), { itemId: 'item-ai-1', warehouseId: wA, day: today, qty: '20', costLines: [{ costTypeId: goods, amount: '20', walletId: wallet }], proofNote: 'فاتورة ورقية' }, user);
    await c().itemAlert.create({ data: { itemId: 'item-ai-m', level: '5' } }); // no stock at all: low
    await c().itemAlert.create({ data: { itemId: 'item-ai-1', level: '3' } }); // 20 on hand: fine
  }, 90_000);
  afterAll(async () => h?.drop());

  const can = () => true;
  const ctx = () => ({ db: c(), now: new Date(), source: 'ASSISTANT' as const, userId: user, can });

  describe('with no provider linked', () => {
    it('the three ready questions are answered from the ERP itself, each number with its formula', async () => {
      const low = await ask(c(), { question: '', readyId: 'low', userId: user, can });
      expect(low.text).toContain('مادة الذكاء');
      expect(low.text).not.toContain('منتج الذكاء');
      expect(low.sources[0]!.formula).toContain('المتاح');
      expect(low.provider).toBeNull();
      const cap = await ask(c(), { question: '', readyId: 'capital', userId: user, can });
      expect(cap.text).toContain(`رأس المال هلّق: ${(await capitalOf(c(), { day: today })).total}`);
      expect(cap.sources[0]!.formula).toContain('رأس المال =');
      const prof = await ask(c(), { question: '', readyId: 'profit', userId: user, can });
      expect(prof.sources[0]!.formula).toContain('الربح الحقيقي =');
    });
    it('a ready question respects the key of its number', async () => {
      const a = await ask(c(), { question: '', readyId: 'capital', userId: user, can: () => false });
      expect(a.sources).toHaveLength(0);
      expect(a.text).toContain('مو من صلاحيات');
    });
    it('a free question has nowhere to go and says so with the dedicated error', async () => {
      await expect(ask(c(), { question: 'شو وضع المخزون؟', userId: user, can })).rejects.toMatchObject({ code: 'NONE' });
    });
  });

  describe('providers and the fallback chain', () => {
    let pa = '', pb = '';
    const calls: string[] = [];
    const standIn = (async (url: string, init: RequestInit) => {
      calls.push(url);
      if (url.startsWith('https://a.test')) return json({}, 500);
      if (url.startsWith('https://b.test')) return json({ choices: [{ message: { content: 'جواب من الثاني' }, finish_reason: 'stop' }], usage: { prompt_tokens: 40, completion_tokens: 10 } });
      void init;
      return json({}, 404);
    }) as unknown as typeof fetch;

    it('a key is sealed: only its last four characters ever show, and a blank one keeps what is stored', async () => {
      pa = await saveProvider(c(), null, { name: 'الأول', kind: 'ANTHROPIC', model: 'm-a', isLocal: false, enabled: true, monthlyBudgetK: 0, key: 'test-key-aaaa1111', url: 'https://a.test' }, user);
      pb = await saveProvider(c(), null, { name: 'الثاني', kind: 'OPENAI_COMPAT', model: 'm-b', isLocal: false, enabled: true, monthlyBudgetK: 1, key: 'test-key-bbbb2222', url: 'https://b.test' }, user);
      const st = await secretStatus(c(), `ai.${pa}.key`);
      expect(st).toMatchObject({ isSet: true, hint: '1111' });
      await saveProvider(c(), pa, { name: 'الأول', kind: 'ANTHROPIC', model: 'm-a2', isLocal: false, enabled: true, monthlyBudgetK: 0 }, user);
      expect((await secretStatus(c(), `ai.${pa}.key`)).hint).toBe('1111');
      expect(JSON.stringify(await c().setting.findMany())).not.toContain('test-key-aaaa1111');
      expect((await listProviders(c())).map((p) => [p.name, p.state])).toEqual([['الأول', 'READY'], ['الثاني', 'READY']]);
    });
    it('a provider that fails hands over to the next, and the usage is counted on the one that answered', async () => {
      const r = await runChain(c(), { system: 's', messages: [{ role: 'user', text: 'x' }], tools: [], maxTokens: 20 }, { fetcher: standIn });
      expect(r.reply.text).toBe('جواب من الثاني');
      expect(r.provider.name).toBe('الثاني');
      expect(r.tried).toEqual([{ name: 'الأول', why: 'رد المزوّد برقم 500' }]);
      const u = await c().aiUsage.findUnique({ where: { providerId_month: { providerId: pb, month: await monthOf(c(), new Date()) } } });
      expect(u).toMatchObject({ inputTokens: 40, outputTokens: 10, calls: 1 });
    });
    it('a provider whose month is spent is skipped without being called; when all are out, the error lists why', async () => {
      await c().aiUsage.update({ where: { providerId_month: { providerId: pb, month: await monthOf(c(), new Date()) } }, data: { inputTokens: 1000 } });
      expect((await listProviders(c())).find((p) => p.id === pb)!.state).toBe('BUDGET');
      calls.length = 0;
      await expect(runChain(c(), { system: 's', messages: [{ role: 'user', text: 'x' }], tools: [], maxTokens: 20 }, { fetcher: standIn })).rejects.toMatchObject({ code: 'ALL_FAILED' });
      expect(calls.some((u) => u.startsWith('https://b.test'))).toBe(false);
    });
    it('the order is the owner\'s: moved up, the second is tried first', async () => {
      await moveProvider(c(), pb, -1, user);
      expect((await listProviders(c())).map((p) => p.name)).toEqual(['الثاني', 'الأول']);
      await moveProvider(c(), pb, 1, user);
      expect((await listProviders(c())).map((p) => p.name)).toEqual(['الأول', 'الثاني']);
    });
    it('a provider with no key, or switched off, is not tried', async () => {
      await saveProvider(c(), pb, { name: 'الثاني', kind: 'OPENAI_COMPAT', model: 'm-b', isLocal: false, enabled: false, monthlyBudgetK: 1 }, user);
      expect((await listProviders(c())).find((p) => p.id === pb)!.state).toBe('OFF');
    });
    it('plain http is allowed only for a local provider', async () => {
      await expect(saveProvider(c(), null, { name: 'بدون تشفير', kind: 'OPENAI_COMPAT', model: 'm', isLocal: false, enabled: true, monthlyBudgetK: 0, url: 'http://10.0.0.5:11434/v1' }, user)).rejects.toThrow('بدون تشفير');
      const id = await saveProvider(c(), null, { name: 'جهازي', kind: 'OPENAI_COMPAT', model: 'm', isLocal: true, enabled: false, monthlyBudgetK: 0, url: 'http://10.0.0.5:11434/v1' }, user);
      expect((await listProviders(c())).find((p) => p.id === id)!.isLocal).toBe(true);
    });
    it('with none usable, a free question fails with the dedicated error and the ready ones still work', async () => {
      await c().aiProvider.updateMany({ data: { enabled: false } });
      await expect(ask(c(), { question: 'سؤال', userId: user, can })).rejects.toBeInstanceOf(NoProviderError);
      expect((await ask(c(), { question: '', readyId: 'low', userId: user, can })).text).toContain('مادة الذكاء');
    });
  });

  describe('a free question, with a stand-in model that calls tools', () => {
    it('the model reads a tool, answers from it, and the numbers come back as sources; a proposal it makes only waits', async () => {
      await c().aiProvider.deleteMany();
      const id = await saveProvider(c(), null, { name: 'نموذج', kind: 'ANTHROPIC', model: 'm', isLocal: false, enabled: true, monthlyBudgetK: 0, key: 'test-key-cccc3333', url: 'https://c.test' }, user);
      const bodies: { messages: { role: string; content: unknown }[]; tools?: { name: string }[] }[] = [];
      let n = 0;
      const f = (async (_u: string, init: RequestInit) => {
        bodies.push(JSON.parse(String(init.body)));
        n++;
        if (n === 1) return json({ content: [{ type: 'tool_use', id: 'tu1', name: 'low_stock', input: {} }], stop_reason: 'tool_use', usage: { input_tokens: 5, output_tokens: 5 } });
        if (n === 2) return json({ content: [{ type: 'tool_use', id: 'tu2', name: 'propose_action', input: { kind: 'PURCHASE_DRAFT', payload: { itemId: 'item-ai-m', warehouseId: wA, qty: '30' }, reason: 'المادة وصلت لحد التنبيه', figures: [{ label: 'المتاح', value: '0', formula: 'الموجود − المحجوز' }] } }], stop_reason: 'tool_use', usage: { input_tokens: 5, output_tokens: 5 } });
        return json({ content: [{ type: 'text', text: 'مادة الذكاء خلصت. اقترحت مسودة شراء.' }], stop_reason: 'end_turn', usage: { input_tokens: 5, output_tokens: 5 } });
      }) as unknown as typeof fetch;
      const a = await ask(c(), { question: 'شو المواد اللي قرّبت تخلص؟ وشو اقتراحك؟', userId: user, can, fetcher: f });
      expect(a.text).toContain('اقترحت مسودة شراء');
      expect(a.provider).toBe('نموذج');
      expect(a.sources.map((s) => s.label)).toContain('مادة الذكاء');
      expect(a.proposalIds).toHaveLength(1);
      // the first request carried the question and the tools; the tool result went back as data, not as a note
      expect(bodies[0]!.tools!.map((t) => t.name)).toContain('propose_action');
      expect(JSON.stringify(bodies[1]!.messages)).toContain('مادة الذكاء');
      expect(await c().purchaseDraft.count()).toBe(0);
      const p = await c().proposal.findUniqueOrThrow({ where: { id: a.proposalIds[0]! } });
      expect(p).toMatchObject({ kind: 'PURCHASE_DRAFT', status: 'PENDING', source: 'ASSISTANT' });
      await c().aiProvider.delete({ where: { id } }).catch(() => undefined);
    });
    it('an asker without the key never gets the tool: the money tools are not even offered', async () => {
      const bodies: { tools?: { name: string }[] }[] = [];
      await saveProvider(c(), null, { name: 'نموذج ثاني', kind: 'ANTHROPIC', model: 'm', isLocal: false, enabled: true, monthlyBudgetK: 0, key: 'test-key-dddd4444', url: 'https://d.test' }, user);
      const f = (async (_u: string, init: RequestInit) => { bodies.push(JSON.parse(String(init.body))); return json({ content: [{ type: 'text', text: 'تمام' }], usage: {} }); }) as unknown as typeof fetch;
      await ask(c(), { question: 'سؤال', userId: user, can: (k) => k !== 'capital.view' && k !== 'profit.view', fetcher: f });
      const names = bodies[0]!.tools!.map((t) => t.name);
      expect(names).not.toContain('capital_now');
      expect(names).not.toContain('profit_period');
      expect(names).toContain('low_stock');
    });
  });

  describe('the guard in front of every tool', () => {
    it('a result with a phone-shaped string never leaves: the tool says it was refused', async () => {
      await c().item.create({ data: { id: 'item-ai-ph', sku: 'AI-PH', name: `عميل ${PHONE_LIKE}`, kind: 'PRODUCT', sourcing: 'READY', unitId: await defaultUnitId(c()) } });
      const r = await runTool(ctx(), 'available_of', { name: 'عميل' });
      expect(r.ok).toBe(false);
      expect(r.text).toContain('انمنعت');
      expect(r.text).not.toContain(PHONE_LIKE);
      await c().item.delete({ where: { id: 'item-ai-ph' } });
    });
    it('every tool result of the real data passes, and none of them has a note or a person in it', async () => {
      for (const name of ['capital_now', 'profit_period', 'low_stock', 'list_warehouses']) {
        const r = await runTool(ctx(), name, {});
        expect(r.ok, name).toBe(true);
        expect(r.text).not.toMatch(/فاتورة ورقية/);
      }
    });
  });

  describe('proposals', () => {
    const transfer = () => ({ fromWarehouseId: wA, toWarehouseId: wB, lines: [{ itemId: 'item-ai-1', qty: '4' }] });
    const make = (kind: string, payload: unknown, reason = 'سبب') => createProposal(c(), { kind, payload, reason, source: 'ASSISTANT' });

    it('the same order twice while it waits is one proposal; a wrong payload is refused', async () => {
      const a = await make('TRANSFER_DRAFT', transfer());
      const b = await make('TRANSFER_DRAFT', { ...transfer(), lines: [{ qty: '4', itemId: 'item-ai-1' }] });
      expect(b).toEqual({ id: a.id, created: false });
      await expect(make('TRANSFER_DRAFT', { fromWarehouseId: wA })).rejects.toMatchObject({ code: 'BAD_INPUT' });
      await expect(make('NOPE', {})).rejects.toMatchObject({ code: 'BAD_INPUT' });
      await rejectProposal(c(), a.id, OWNER);
      expect((await make('TRANSFER_DRAFT', transfer())).created).toBe(true);
    });

    it('«وافق» runs the service once — two approvals at the same moment make ONE transfer — and «تراجع» cancels it', async () => {
      const before = await c().transfer.count();
      const { id } = (await listProposals(c(), { status: ['PENDING'] })).find((p) => p.kind === 'TRANSFER_DRAFT')!;
      const results = await Promise.allSettled([approveProposal(c(), id, OWNER), approveProposal(c(), id, OWNER)]);
      expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
      expect(results.find((r) => r.status === 'rejected')!).toMatchObject({ reason: expect.objectContaining({ message: 'القرار انتخذ من قبل' }) });
      expect(await c().transfer.count()).toBe(before + 1);
      const p = await c().proposal.findUniqueOrThrow({ where: { id } });
      expect(p.status).toBe('EXECUTED');
      const tid = String((p.result as { transferId: string }).transferId);
      expect((await c().transfer.findUniqueOrThrow({ where: { id: tid } })).status).toBe('DRAFT');
      await undoProposal(c(), id, OWNER);
      expect((await c().transfer.findUniqueOrThrow({ where: { id: tid } })).status).toBe('CANCELLED');
      expect((await c().proposal.findUniqueOrThrow({ where: { id } })).status).toBe('UNDONE');
      await expect(undoProposal(c(), id, OWNER)).rejects.toMatchObject({ message: 'انعمل تراجع من قبل' });
    });

    it('the approver needs «قرّر بالمقترحات» AND the key of the thing; nothing runs without them', async () => {
      const { id } = await make('PURCHASE_DRAFT', { itemId: 'item-ai-m', warehouseId: wA, qty: '12' });
      const noDecide = { id: 'x', permissions: new Set(['batches.receive']) };
      const noKind = { id: 'y', permissions: new Set(['proposals.decide']) };
      await expect(approveProposal(c(), id, noDecide)).rejects.toMatchObject({ code: 'NOT_ALLOWED' });
      await expect(approveProposal(c(), id, noKind)).rejects.toMatchObject({ code: 'NOT_ALLOWED' });
      await expect(rejectProposal(c(), id, noDecide)).rejects.toMatchObject({ code: 'NOT_ALLOWED' });
      expect(await c().purchaseDraft.count()).toBe(0);
      expect((await c().proposal.findUniqueOrThrow({ where: { id } })).status).toBe('PENDING');
    });

    it('the red switch: nothing executes, proposals keep arriving and keep waiting, and resuming lets them through', async () => {
      await setExecutionStopped(c(), true, user);
      expect(await executionStopped(c())).toBe(true);
      const { id } = (await listProposals(c(), { status: ['PENDING'] })).find((p) => p.kind === 'PURCHASE_DRAFT')!;
      await expect(approveProposal(c(), id, OWNER)).rejects.toMatchObject({ code: 'STOPPED' });
      const later = await make('COUNT_OPEN', { warehouseId: wB });
      expect(later.created).toBe(true);
      expect(await c().purchaseDraft.count()).toBe(0);
      expect((await c().proposal.count({ where: { status: 'PENDING' } }))).toBeGreaterThanOrEqual(2);
      expect(await c().auditLog.count({ where: { action: 'proposals.stop' } })).toBe(1);
      await setExecutionStopped(c(), false, user);
      await approveProposal(c(), id, OWNER);
      expect(await c().purchaseDraft.count({ where: { status: 'DRAFT' } })).toBe(1);
    });

    it('a purchase draft goes back with «تراجع»; a count opens and is voided; an alert level is restored to what it was', async () => {
      const pd = (await c().proposal.findFirstOrThrow({ where: { kind: 'PURCHASE_DRAFT', status: 'EXECUTED' } })).id;
      await undoProposal(c(), pd, OWNER);
      expect(await c().purchaseDraft.count({ where: { status: 'CANCELLED' } })).toBe(1);

      const co = (await c().proposal.findFirstOrThrow({ where: { kind: 'COUNT_OPEN', status: 'PENDING' } })).id;
      await approveProposal(c(), co, OWNER);
      const sheet = await c().countSheet.findFirstOrThrow({ where: { warehouseId: wB } });
      expect(sheet.status).toBe('OPEN');
      await undoProposal(c(), co, OWNER);
      expect((await c().countSheet.findUniqueOrThrow({ where: { id: sheet.id } })).status).toBe('VOIDED');

      const al = (await make('ALERT_LEVEL', { itemId: 'item-ai-m', level: '9' })).id;
      await approveProposal(c(), al, OWNER);
      expect((await c().itemAlert.findUniqueOrThrow({ where: { itemId: 'item-ai-m' } })).level.toString()).toBe('9');
      await undoProposal(c(), al, OWNER);
      expect((await c().itemAlert.findUniqueOrThrow({ where: { itemId: 'item-ai-m' } })).level.toString()).toBe('5');
    });

    it('a duplicate expense is voided by its proposal — and that one cannot be taken back', async () => {
      const type = (await c().expenseType.create({ data: { name: 'مصروف الذكاء', group: 'عام', defaultLevel: 'GENERAL', defaultSplit: 'EQUAL' } })).id;
      const e = await createExpense(c(), { expenseTypeId: type, amount: '7', walletId: wallet, level: 'GENERAL', method: 'EQUAL', day: today }, user);
      const { id } = await make('EXPENSE_VOID', { expenseId: e.id });
      await approveProposal(c(), id, OWNER);
      expect(await c().journalEntry.count({ where: { reversalOfId: e.entryId } })).toBe(1);
      await expect(undoProposal(c(), id, OWNER)).rejects.toMatchObject({ message: 'هالنوع ما فيه تراجع' });
      expect((await c().proposal.findUniqueOrThrow({ where: { id } })).status).toBe('EXECUTED');
    });

    it('a proposal the service refuses is marked «ما انعمل» with the plain reason, and changes nothing', async () => {
      const { id } = await make('ADS_APPROVE', { ids: ['no-such-day'] });
      await expect(approveProposal(c(), id, OWNER)).rejects.toMatchObject({ code: 'FAILED' });
      const p = await c().proposal.findUniqueOrThrow({ where: { id } });
      expect(p.status).toBe('FAILED');
      expect(p.error).toContain('مو موجود');
      await expect(approveProposal(c(), id, OWNER)).rejects.toMatchObject({ message: 'القرار انتخذ من قبل' });
    });

    it('every step leaves an audit row, and ProposalError is the only thing the screens have to catch', async () => {
      const actions = (await c().auditLog.findMany({ where: { entity: 'Proposal' }, select: { action: true } })).map((a) => a.action);
      for (const a of ['proposal.create', 'proposal.execute', 'proposal.undo', 'proposal.reject', 'proposal.fail']) expect(actions).toContain(a);
      expect(new ProposalError('FAILED', 'x')).toBeInstanceOf(Error);
    });
  });

  describe('the connector door /api/mcp', () => {
    let key = '', keyNoCosts = '';
    const rpc = async (body: unknown, k?: string) => {
      const route = await import('@/app/api/mcp/route');
      return route.POST(new Request('http://erp.test/api/mcp', { method: 'POST', headers: { 'content-type': 'application/json', ...(k ? { authorization: `Bearer ${k}` } : {}) }, body: JSON.stringify(body) }));
    };
    it('no key, a key without the cost mark: refused', async () => {
      key = (await createToken(c(), { name: 'موصّل', system: 'COMMAND', scopes: ['mcp.use'], withCosts: true, makerHasCosts: true }, user)).key;
      // a money scope always carries the cost mark; only the sealed fallback secret of the door has none
      keyNoCosts = 'test-door-secret-0001';
      await putSecret(c(), 'door.mcp.use', keyNoCosts, user);
      expect((await rpc({ jsonrpc: '2.0', id: 1, method: 'ping' })).status).toBe(401);
      expect((await rpc({ jsonrpc: '2.0', id: 1, method: 'ping' }, keyNoCosts)).status).toBe(403);
      const get = await import('@/app/api/mcp/route');
      expect((await get.GET(new Request('http://erp.test/api/mcp', { headers: { authorization: `Bearer ${key}` } }))).status).toBe(405);
    });
    it('initialize, list, call: the tools are the same read tools, and the only writer writes a proposal', async () => {
      const init = (await (await rpc({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} }, key)).json()) as { result: { serverInfo: { name: string }; capabilities: { tools: object } } };
      expect(init.result.serverInfo.name).toBe('erp');
      expect((await rpc({ jsonrpc: '2.0', method: 'notifications/initialized' }, key)).status).toBe(202);
      const list = (await (await rpc({ jsonrpc: '2.0', id: 2, method: 'tools/list' }, key)).json()) as { result: { tools: { name: string; inputSchema: unknown }[] } };
      expect(list.result.tools.map((t) => t.name)).toEqual(expect.arrayContaining(['capital_now', 'low_stock', 'propose_action']));
      const low = (await (await rpc({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'low_stock', arguments: {} } }, key)).json()) as { result: { isError: boolean; content: { text: string }[] } };
      expect(low.result.isError).toBe(false);
      expect(low.result.content[0]!.text, low.result.content[0]!.text).toContain('مادة الذكاء');
      const transfers = await c().transfer.count();
      const prop = (await (await rpc({ jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'propose_action', arguments: { kind: 'ALERT_LEVEL', payload: { itemId: 'item-ai-1', level: '8' }, reason: 'من الموصّل' } } }, key)).json()) as { result: { isError: boolean } };
      expect(prop.result.isError, JSON.stringify(prop)).toBe(false);
      const p = await c().proposal.findFirstOrThrow({ where: { source: 'CONNECTOR' } });
      expect(p).toMatchObject({ kind: 'ALERT_LEVEL', status: 'PENDING' });
      expect((await c().itemAlert.findUniqueOrThrow({ where: { itemId: 'item-ai-1' } })).level.toString()).toBe('3');
      expect(await c().transfer.count()).toBe(transfers);
    });
    it('an unknown tool or method is a JSON-RPC error, never a crash', async () => {
      const a = (await (await rpc({ jsonrpc: '2.0', id: 5, method: 'tools/call', params: { name: 'drop_everything' } }, key)).json()) as { error: { code: number } };
      expect(a.error.code).toBe(-32602);
      const b = (await (await rpc({ jsonrpc: '2.0', id: 6, method: 'resources/list' }, key)).json()) as { error: { code: number } };
      expect(b.error.code).toBe(-32601);
      const bad = await rpc({ nope: true }, key);
      expect(((await bad.json()) as { error: { code: number } }).error.code).toBe(-32600);
    });
  });
});
