/**
 * Expenses (02 §5.6). An expense is typed ONCE, at its own level (GENERAL · COUNTRY · WAREHOUSE · STORE), paid from a wallet, and posted as
 * `EXPENSE ← WALLET` through `post()` (plus the wallet's commission as a pair of lines, same expense type, flagged). The `Expense` row is written
 * once; voiding it is a reversing entry and it stays on the list, marked. Where it lands below its level is DERIVED (`allocate.ts`) into
 * `ExpenseAllocation` rows per month — rebuilt when it is typed, when a store↔warehouse link changes (current month only) and nightly. An expense is
 * counted in exactly one level's «own» total; the levels below show what reached them from above, never summed with the expense itself.
 */
import { randomUUID } from 'node:crypto';
import type { Prisma, PrismaClient } from '@prisma/client';
import { audit } from '../audit/log';
import { type LineInput, post } from '../ledger/post';
import { reverse } from '../ledger/reverse';
import { type Dec, D, ZERO, fixed, sum } from '../money/decimal';
import { baseCurrency, dateToDay, rateFor, todayOf } from '../rates/rates';
import { getSetting } from '../settings/settings';
import { inTx } from '../tx';
import { assertAmount, assertRealDay } from '../wallets/dates';
import { type AllocRow, type Basis, type ExpenseInput, type Level, type Method, type RowLevel, type Tree, allocate, firstChildren } from './allocate';
import { loadBasis } from './basis';
import { ExpenseError } from './errors';
import { StockError } from '../stock/errors';
import { saveProof } from '../stock/proof';
import { loadTree } from './tree';
import { baseOf as lineBase } from '../ledger/unrated';

type Client = PrismaClient | Prisma.TransactionClient;
const clean = (t: string | undefined | null) => (t ?? '').trim().replace(/\s+/g, ' ');

export const LEVEL_LABELS: Record<Level, string> = { GENERAL: 'عام', COUNTRY: 'بلد', WAREHOUSE: 'مخزن', STORE: 'متجر' };
export const METHOD_LABELS: Record<Method, string> = { EQUAL: 'بالتساوي', BY_ORDERS: 'على عدد الطلبات', BY_SALES: 'على المبيعات', PERCENT: 'نسب بإيدك' };
export const ROW_LEVEL_LABELS: Record<RowLevel, string> = { COUNTRY: 'بلد', WAREHOUSE: 'مخزن', STORE: 'متجر', ITEM: 'منتج' };
const isLevel = (x: string): x is Level => x in LEVEL_LABELS;
const isMethod = (x: string): x is Method => x in METHOD_LABELS;

export interface NewExpense {
  expenseTypeId: string;
  amount: string;
  walletId: string;
  commission?: string;
  level: string;
  countryId?: string | null;
  warehouseId?: string | null;
  storeId?: string | null;
  itemId?: string | null;
  method: string;
  /** PERCENT: {childId: "33.5"}. */
  percents?: Record<string, string> | null;
  day: string;
  note?: string;
  /** The photo of the receipt as sent: saved inside the expense's own transaction, only once every check passed (a refused expense leaves no photo). */
  proof?: { name: string; mime: string; bytes: Uint8Array } | null;
  /** Where it was typed: ERP (default), STORE (the order system), PAYOUT. With `sourceRef` it is unique: the same one is never booked twice. */
  source?: string;
  sourceRef?: string;
}

interface Checked {
  level: Level;
  method: Method;
  countryId: string | null;
  warehouseId: string | null;
  storeId: string | null;
  itemId: string | null;
  percents: Record<string, string> | null;
}

/** The level's own node must exist; the rest of its tags follow from it. PERCENT must name the children of this level and total 100. */
async function check(client: Client, tree: Tree, input: NewExpense): Promise<Checked> {
  if (!isLevel(input.level)) throw new ExpenseError('BAD_INPUT', 'اختار وين بينزل المصروف: عام أو بلد أو مخزن أو متجر');
  if (!isMethod(input.method)) throw new ExpenseError('BAD_INPUT', 'اختار طريقة التقسيم');
  const level = input.level;
  let method: Method = input.method;
  let countryId: string | null = null, warehouseId: string | null = null, storeId: string | null = null, itemId: string | null = null;
  if (level === 'COUNTRY') {
    countryId = input.countryId?.trim() || null;
    if (!countryId || !tree.countries.some((c) => c.id === countryId)) throw new ExpenseError('BAD_INPUT', 'اختار البلد');
  } else if (level === 'WAREHOUSE') {
    warehouseId = input.warehouseId?.trim() || null;
    const w = tree.warehouses.find((x) => x.id === warehouseId);
    if (!w) throw new ExpenseError('BAD_INPUT', 'اختار المخزن');
    countryId = w.countryId;
  } else if (level === 'STORE') {
    storeId = input.storeId?.trim() || null;
    if (!storeId || !(await client.storeMirror.findFirst({ where: { id: storeId, goneAt: null, ...(input.source === 'ADS' ? {} : { isTest: false }) } }))) throw new ExpenseError('BAD_INPUT', 'اختار المتجر');
    itemId = input.itemId?.trim() || null;
    if (itemId && !(await client.item.findUnique({ where: { id: itemId } }))) throw new ExpenseError('BAD_INPUT', 'المنتج مو موجود');
    // the country follows the store only when the ERP knows that country (the order system's are imported once, on request)
    const sc = (await client.storeMirror.findUnique({ where: { id: storeId } }))?.countryId;
    if (sc && (await client.country.findUnique({ where: { id: sc } }))) countryId = sc;
  }
  let percents: Record<string, string> | null = null;
  if (itemId) method = 'EQUAL'; // already per product: nothing below it to split
  if (method === 'PERCENT') {
    const kids = firstChildren(tree, { level, countryId, warehouseId, storeId });
    if (kids.length === 0) throw new ExpenseError('BAD_INPUT', 'ما في تحت هالمستوى شي ينقسم عليه — اختار طريقة غير النسب');
    percents = {};
    let total: Dec = ZERO;
    for (const k of kids) {
      const raw = (input.percents?.[k.node.id] ?? '0').trim() || '0';
      if (!/^\d+(\.\d{1,3})?$/.test(raw)) throw new ExpenseError('BAD_INPUT', `النسبة مش مفهومة عند «${k.node.name}»`);
      percents[k.node.id] = D(raw).toString();
      total = total.plus(D(raw));
    }
    if (!total.equals(D('100'))) throw new ExpenseError('BAD_INPUT', `مجموع النسب لازم يكون 100، هلق ${total.toString()}`);
  }
  return { level, method, countryId, warehouseId, storeId, itemId, percents };
}

const monthOf = (day: string) => day.slice(0, 7);

/** Which of these entries were reversed, with the reason given. */
export async function reversals(client: Client, entryIds: string[]): Promise<Map<string, string>> {
  if (entryIds.length === 0) return new Map();
  const rs = await client.journalEntry.findMany({ where: { reversalOfId: { in: entryIds } }, select: { reversalOfId: true, memo: true } });
  return new Map(rs.map((r) => [r.reversalOfId!, r.memo ?? '']));
}

function toInput(e: { id: string; level: string; countryId: string | null; warehouseId: string | null; storeId: string | null; itemId: string | null; method: string; percents: unknown }, amountBase: string): ExpenseInput {
  return {
    id: e.id, level: e.level as Level, countryId: e.countryId, warehouseId: e.warehouseId, storeId: e.storeId, itemId: e.itemId,
    method: e.method as Method, percents: (e.percents as Record<string, string> | null) ?? null, amountBase,
  };
}

/** The expense with its commission in the base currency: the sum of its EXPENSE lines. Null while any of them waits for a rate (Fix 1c): no figure is better than a short one. */
async function amountBaseOf(client: Client, entryId: string): Promise<string | null> {
  const lines = await client.journalLine.findMany({ where: { entryId, account: 'EXPENSE' }, select: { amountBase: true } });
  if (lines.some((l) => l.amountBase === null)) return null;
  return fixed(sum(lines.map((l) => lineBase(l))), 6);
}

/** `amountBaseOf` for many entries in ONE read (a month's rebuild used to ask once per expense): entry id → figure, or null while one of its lines waits for a rate. An entry with no EXPENSE line answers like the single read (zero). */
async function amountBasesOf(client: Client, entryIds: string[]): Promise<Map<string, string | null>> {
  const out = new Map<string, string | null>();
  if (entryIds.length === 0) return out;
  const lines = await client.journalLine.findMany({ where: { entryId: { in: entryIds }, account: 'EXPENSE' }, select: { entryId: true, amountBase: true } });
  const by = new Map<string, typeof lines>();
  for (const l of lines) by.set(l.entryId, [...(by.get(l.entryId) ?? []), l]);
  for (const id of entryIds) {
    const own = by.get(id) ?? [];
    out.set(id, own.some((l) => l.amountBase === null) ? null : fixed(sum(own.map((l) => lineBase(l))), 6));
  }
  return out;
}

/** The sentence of an expense that is saved but cannot be spread yet. */
export const EXPENSE_WAITS_SENTENCE = 'ما في سعر صرف لهاليوم لهالعملة: المصروف بينحفظ ومحفظتك بتنقص بعملتها، وبينقسم على المتاجر لما تكتب سعر الصرف من «أسعار الصرف».';

export function createExpense(client: Client, input: NewExpense, userId: string | null) {
  return inTx(client, async (tx) => {
    if (input.source && input.sourceRef) {
      const had = await tx.expense.findUnique({ where: { source_sourceRef: { source: input.source, sourceRef: input.sourceRef } } });
      if (had) return had;
    }
    const type = await tx.expenseType.findUnique({ where: { id: input.expenseTypeId } });
    if (!type || !type.isActive) throw new ExpenseError('BAD_INPUT', 'اختار نوع المصروف');
    const w = await tx.wallet.findUnique({ where: { id: input.walletId } });
    if (!w) throw new ExpenseError('NOT_FOUND', 'المحفظة مو موجودة');
    if (!w.isActive) throw new ExpenseError('NOT_ALLOWED', 'المحفظة موقوفة');
    const amount = assertAmount(input.amount, 'المبلغ', { positive: true });
    const commission = input.commission?.trim() ? assertAmount(input.commission, 'العمولة') : '0';
    const day = await assertRealDay(tx, input.day);
    const tree = await loadTree(tx);
    const c = await check(tx, tree, input);

    const id = randomUUID();
    const dims: { countryId?: string; warehouseId?: string; storeId?: string } = {
      ...(c.countryId ? { countryId: c.countryId } : {}),
      ...(c.warehouseId ? { warehouseId: c.warehouseId } : {}),
      ...(c.storeId ? { storeId: c.storeId } : {}),
    };
    const lines: LineInput[] = [
      { account: 'EXPENSE', amount, currencyCode: w.currencyCode, expenseTypeId: type.id, ...dims },
      { account: 'WALLET', amount: `-${amount}`, currencyCode: w.currencyCode, walletId: w.id, ...dims },
    ];
    if (!D(commission).isZero()) {
      lines.push(
        { account: 'EXPENSE', amount: commission, currencyCode: w.currencyCode, expenseTypeId: type.id, isCommission: true, ...dims },
        { account: 'WALLET', amount: `-${commission}`, currencyCode: w.currencyCode, walletId: w.id, isCommission: true, ...dims }
      );
    }
    // Fix 1c: a wallet whose currency has no rate for the day does not refuse the expense — its two lines are written unrated (the wallet is true in its own currency at once),
    // and the expense is spread over the tree when the rate is typed (the rating pass rebuilds its month)
    let proofFileId: string | null = null;
    if (input.proof && input.proof.bytes.length > 0) {
      try {
        proofFileId = await saveProof(tx, input.proof, userId);
      } catch (e) {
        if (e instanceof StockError) throw new ExpenseError('BAD_INPUT', e.message);
        throw e;
      }
    }
    const { entry } = await post(tx, { key: `expense:${id}`, occurredOn: day, docType: 'EXPENSE', docId: id, memo: clean(input.note) || undefined, createdById: userId, lines, allowUnrated: true });
    const row = await tx.expense.create({
      data: {
        id, expenseTypeId: type.id, amount, currencyCode: w.currencyCode, walletId: w.id, commission, level: c.level,
        countryId: c.countryId, warehouseId: c.warehouseId, storeId: c.storeId, itemId: c.itemId, method: c.method,
        percents: c.percents ?? undefined, occurredOn: new Date(`${day}T00:00:00Z`), note: clean(input.note) || null, proofFileId,
        source: input.source ?? 'ERP', sourceRef: input.sourceRef ?? null, entryId: entry.id, createdById: userId,
      },
    });
    await rebuildAllocations(tx, monthOf(day), { tree });
    await audit(tx, { userId, action: 'expense.create', entity: 'Expense', entityId: row.id, after: { entryId: entry.id, level: c.level, amount, commission, day, method: c.method } });
    return row;
  });
}

/** Cancels an expense with a reason: a reversing entry, its derived shares go, the row stays on the list marked. */
export function voidExpense(client: Client, expenseId: string, reason: string, userId: string | null) {
  return inTx(client, async (tx) => {
    if (!clean(reason)) throw new ExpenseError('BAD_INPUT', 'اكتب سبب الإلغاء');
    const e = await tx.expense.findUnique({ where: { id: expenseId } });
    if (!e) throw new ExpenseError('NOT_FOUND', 'المصروف مو موجود');
    const r = await reverse(tx, e.entryId, reason, { userId });
    await tx.expenseAllocation.deleteMany({ where: { expenseId } });
    if (!r.replayed) await audit(tx, { userId, action: 'expense.void', entity: 'Expense', entityId: e.id, after: { reason: clean(reason), reversalId: r.entry.id } });
    return r.entry;
  });
}

/**
 * Derives the shares of one month from scratch, with the tree and the basis as they are now. Cancelled expenses have none. Past months are never
 * rebuilt by a link change (only the current one is), so a closed month keeps what it showed.
 */
export function rebuildAllocations(client: Client, month: string, opts: { tree?: Tree; basis?: Basis; only?: string[] } = {}) {
  return inTx(client, async (tx) => {
    // two rebuilds of one month (a saved expense, the rating pass) must not both insert their full set
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${'expense-alloc:' + month}))`;
    const from = new Date(`${month}-01T00:00:00Z`);
    const next = new Date(Date.UTC(from.getUTCFullYear(), from.getUTCMonth() + 1, 1));
    const inMonth = await tx.expense.findMany({ where: { occurredOn: { gte: from, lt: next } }, orderBy: [{ occurredOn: 'asc' }, { id: 'asc' }] });
    const gone = await reversals(tx, inMonth.map((e) => e.entryId));
    const only = opts.only ? new Set(opts.only) : null;
    // `only`: the rating pass re-splits just the expenses it rated — what the month already showed for the others stays as it was
    const list = inMonth.filter((e) => !gone.has(e.entryId) && (!only || only.has(e.id)));
    await tx.expenseAllocation.deleteMany({ where: only ? { month, expenseId: { in: [...only] } } : { month } });
    if (list.length === 0) return 0;
    const tree = opts.tree ?? (await loadTree(tx));
    const basis = opts.basis ?? (await loadBasis(tx, month));
    const places = await getSetting(tx, 'expenses.allocationPlaces');
    const inputs: ExpenseInput[] = [];
    const bases = await amountBasesOf(tx, list.map((e) => e.entryId));
    for (const e of list) {
      const base = bases.get(e.entryId) ?? null;
      if (base !== null) inputs.push(toInput(e, base)); // an expense still waiting for its rate is spread when it has one
    }
    if (inputs.length === 0) return 0;
    const rows = allocate(inputs, tree, basis, places);
    if (rows.length) {
      await tx.expenseAllocation.createMany({
        data: rows.map((r) => ({ expenseId: r.expenseId, month, level: r.level, nodeId: r.nodeId, parentId: r.parentId, amountBase: r.amountBase, method: r.method, basisValue: r.basisValue, basisTotal: r.basisTotal, fellBack: r.fellBack })),
      });
    }
    return rows.length;
  });
}

/** Rebuilds the current month (owner's zone): what a link change and the nightly pass do. */
export async function rebuildCurrentMonth(client: Client, now = new Date()) {
  const month = monthOf(await todayOf(client, now));
  return { month, rows: await rebuildAllocations(client, month) };
}

// ── what a screen shows ─────────────────────────────────────────────────────────────────────────────────────────

export interface TreeRow {
  level: RowLevel;
  nodeId: string;
  name: string;
  parentId: string | null;
  amountBase: string;
  method: Method | 'OWN';
  methodLabel: string;
  basisValue: string | null;
  basisTotal: string | null;
  fellBack: boolean;
  /** «كيف انقسم؟» in one sentence. */
  why: string;
}

function names(tree: Tree, extra: { id: string; name: string }[] = []): Map<string, string> {
  const m = new Map<string, string>();
  for (const x of extra) m.set(x.id, x.name);
  for (const c of tree.countries) m.set(c.id, c.name);
  for (const w of tree.warehouses) m.set(w.id, w.name);
  for (const list of [...Object.values(tree.storesOfWarehouse), ...Object.values(tree.storesOfCountry), ...Object.values(tree.itemsOfStore)]) for (const s of list) m.set(s.id, s.name);
  return m;
}

/** The order the tree is walked in (countries, their warehouses, their stores, their products): the order a split is shown in. */
function treeRank(tree: Tree): Map<string, number> {
  const m = new Map<string, number>();
  const see = (id: string) => { if (!m.has(id)) m.set(id, m.size); };
  for (const c of tree.countries) see(c.id);
  for (const w of tree.warehouses) see(w.id);
  for (const list of Object.values(tree.storesOfWarehouse)) for (const x of list) see(x.id);
  for (const list of Object.values(tree.storesOfCountry)) for (const x of list) see(x.id);
  for (const list of Object.values(tree.itemsOfStore)) for (const x of list) see(x.id);
  return m;
}

function sentence(r: AllocRow, name: string, parentName: string): string {
  if (r.method === 'OWN') return 'هون انكتب المصروف';
  if (r.method === 'EQUAL') return r.fellBack ? `ما في طلبات أو مبيعات هالشهر لنقسم عليها، فانقسم بالتساوي على أبناء «${parentName}»` : `انقسم بالتساوي على أبناء «${parentName}»`;
  if (r.method === 'PERCENT') return `النسبة اللي كتبتها: ${r.basisValue ? D(r.basisValue).toString() : '0'}٪ من «${parentName}»`;
  const what = r.method === 'BY_ORDERS' ? 'الطلبات' : 'المبيعات';
  return `«${name}»: ${r.basisValue ? D(r.basisValue).toString() : '0'} من ${r.basisTotal ? D(r.basisTotal).toString() : '0'} ${what}`;
}

function drawRows(rows: AllocRow[], nm: Map<string, string>): TreeRow[] {
  return rows.map((r) => {
    const name = nm.get(r.nodeId) ?? '—';
    const parentName = r.parentId ? nm.get(r.parentId) ?? '—' : 'الكل';
    return {
      level: r.level, nodeId: r.nodeId, name, parentId: r.parentId, amountBase: r.amountBase, method: r.method,
      methodLabel: r.method === 'OWN' ? 'بدايته' : METHOD_LABELS[r.method], basisValue: r.basisValue, basisTotal: r.basisTotal, fellBack: r.fellBack,
      why: sentence(r, name, parentName),
    };
  });
}

export interface Preview {
  /** Null while the wallet's currency has no rate for the day. */
  baseAmount: string | null;
  baseCurrency: string;
  rows: TreeRow[];
  /** Fix 1c: said instead of the split when there is no rate — the expense still saves. */
  pendingRate: string | null;
}

/** «وين بينزل هالمصروف» before it is saved: the same cascade on the numbers typed so far. Nothing is written. */
export async function previewExpense(client: Client, input: NewExpense): Promise<Preview> {
  const w = await client.wallet.findUnique({ where: { id: input.walletId } });
  if (!w) throw new ExpenseError('BAD_INPUT', 'اختار المحفظة');
  const amount = assertAmount(input.amount, 'المبلغ', { positive: true });
  const commission = input.commission?.trim() ? assertAmount(input.commission, 'العمولة') : '0';
  const day = input.day;
  const tree = await loadTree(client);
  const c = await check(client, tree, input);
  const r = await rateFor(client, day, w.currencyCode);
  if (!r) return { baseAmount: null, baseCurrency: await baseCurrency(client), rows: [], pendingRate: EXPENSE_WAITS_SENTENCE };
  const base = D(amount).plus(D(commission)).times(D(String(r.rate)));
  const month = monthOf(day);
  const places = await getSetting(client, 'expenses.allocationPlaces');
  const basis = await loadBasis(client, month);
  const rows = allocate([{ id: 'preview', ...c, amountBase: fixed(base, 6) }], tree, basis, places);
  const nm = names(tree);
  return { baseAmount: fixed(base, 6), baseCurrency: await baseCurrency(client), rows: drawRows(rows, nm), pendingRate: null };
}

export interface ExpenseListRow {
  id: string;
  day: string;
  typeName: string;
  group: string;
  amount: string;
  commission: string;
  currencyCode: string;
  walletName: string;
  level: Level;
  levelLabel: string;
  where: string;
  method: Method;
  methodLabel: string;
  note: string | null;
  /** A photo of the receipt was taken (served by the expense's id, never by the file's). */
  hasProof: boolean;
  source: string;
  voided: boolean;
  voidReason: string | null;
  /** Fix 1c: saved, but its two lines wait for an exchange rate — it is not spread over the tree yet. */
  ratePending: boolean;
}

export interface ExpenseFilter {
  from?: string;
  to?: string;
  typeId?: string;
  level?: string;
  countryId?: string;
  storeId?: string;
  walletId?: string;
  includeVoided?: boolean;
  take?: number;
  /** Rows older than this expense — the next page. */
  before?: string;
}

export async function listExpenses(client: Client, f: ExpenseFilter = {}): Promise<{ rows: ExpenseListRow[]; more: boolean }> {
  const where: Prisma.ExpenseWhereInput = {
    ...(f.from || f.to ? { occurredOn: { ...(f.from ? { gte: new Date(`${f.from}T00:00:00Z`) } : {}), ...(f.to ? { lte: new Date(`${f.to}T00:00:00Z`) } : {}) } } : {}),
    ...(f.typeId ? { expenseTypeId: f.typeId } : {}),
    ...(f.level ? { level: f.level } : {}),
    ...(f.countryId ? { countryId: f.countryId } : {}),
    ...(f.storeId ? { storeId: f.storeId } : {}),
    ...(f.walletId ? { walletId: f.walletId } : {}),
  };
  const take = f.take ?? (await getSetting(client, 'expenses.pageSize'));
  const all = await client.expense.findMany({ where, orderBy: [{ occurredOn: 'desc' }, { createdAt: 'desc' }, { id: 'desc' }] });
  const gone = await reversals(client, all.map((e) => e.entryId));
  let list = f.includeVoided === false ? all.filter((e) => !gone.has(e.entryId)) : all;
  if (f.before) {
    const i = list.findIndex((e) => e.id === f.before);
    if (i >= 0) list = list.slice(i + 1);
  }
  const page = list.slice(0, take);
  const [types, wallets, tree] = await Promise.all([
    client.expenseType.findMany({ where: { id: { in: [...new Set(page.map((e) => e.expenseTypeId))] } } }),
    client.wallet.findMany({ where: { id: { in: [...new Set(page.map((e) => e.walletId))] } }, select: { id: true, name: true } }),
    loadTree(client),
  ]);
  const stores = await client.storeMirror.findMany({ select: { id: true, name: true } });
  const nm = names(tree, stores);
  const waiting = new Set((await client.journalLine.groupBy({ by: ['entryId'], where: { entryId: { in: page.map((e) => e.entryId) }, amountBase: null } })).map((g) => g.entryId));
  const tMap = new Map(types.map((t) => [t.id, t])), wMap = new Map(wallets.map((w) => [w.id, w.name]));
  const rows: ExpenseListRow[] = page.map((e) => {
    const level = e.level as Level;
    const node = level === 'COUNTRY' ? e.countryId : level === 'WAREHOUSE' ? e.warehouseId : level === 'STORE' ? e.storeId : null;
    const t = tMap.get(e.expenseTypeId);
    const rev = gone.get(e.entryId);
    return {
      id: e.id, day: dateToDay(e.occurredOn), typeName: t?.name ?? '—', group: t?.group ?? '', amount: fixed(D(e.amount), 3), commission: fixed(D(e.commission), 3),
      currencyCode: e.currencyCode, walletName: wMap.get(e.walletId) ?? '—', level, levelLabel: LEVEL_LABELS[level],
      where: level === 'GENERAL' ? 'كل البلدان' : node ? nm.get(node) ?? '—' : '—', method: e.method as Method, methodLabel: METHOD_LABELS[e.method as Method] ?? e.method,
      note: e.note, hasProof: !!e.proofFileId, source: e.source, voided: rev !== undefined, voidReason: rev ?? null, ratePending: waiting.has(e.entryId),
    };
  });
  return { rows, more: list.length > take };
}

/** «كيف انقسم؟» of one expense: the shares stored for its month, with names and a sentence for each. */
export async function explainExpense(client: Client, expenseId: string): Promise<{ expense: ExpenseListRow; rows: TreeRow[]; baseAmount: string | null }> {
  const e = await client.expense.findUnique({ where: { id: expenseId } });
  if (!e) throw new ExpenseError('NOT_FOUND', 'المصروف مو موجود');
  const day = dateToDay(e.occurredOn);
  const expense = (await listExpenses(client, { from: day, to: day, take: 100000 })).rows.find((x) => x.id === e.id);
  if (!expense) throw new ExpenseError('NOT_FOUND', 'المصروف مو موجود');
  const stored = await client.expenseAllocation.findMany({ where: { expenseId } });
  const tree = await loadTree(client);
  const rank = treeRank(tree);
  const levelRank: Record<string, number> = { COUNTRY: 0, WAREHOUSE: 1, STORE: 2, ITEM: 3 };
  stored.sort((a, b) =>
    (levelRank[a.level]! - levelRank[b.level]!) ||
    ((rank.get(a.parentId ?? '') ?? -1) - (rank.get(b.parentId ?? '') ?? -1)) ||
    ((rank.get(a.nodeId) ?? 1e9) - (rank.get(b.nodeId) ?? 1e9)));
  const stores = await client.storeMirror.findMany({ select: { id: true, name: true } });
  const nm = names(tree, stores);
  const rows = drawRows(stored.map((s) => ({ expenseId, level: s.level as RowLevel, nodeId: s.nodeId, parentId: s.parentId, amountBase: fixed(D(s.amountBase), 6), method: s.method as Method | 'OWN', basisValue: s.basisValue ? s.basisValue.toString() : null, basisTotal: s.basisTotal ? s.basisTotal.toString() : null, fellBack: s.fellBack })), nm);
  return { expense, rows, baseAmount: await amountBaseOf(client, e.entryId) };
}

// ── totals ──────────────────────────────────────────────────────────────────────────────────────────────────────

export interface NodeCost {
  /** What was typed at this very node. */
  own: string;
  /** What reached it from above. */
  fromAbove: string;
  /** own + fromAbove: the cost this node carries. */
  total: string;
}

/** What each node carries for a month: its own typed expenses and what reached it from above. Each expense counts at one level only as «own». */
export async function nodeCosts(client: Client, month: string): Promise<Map<string, NodeCost>> {
  const rows = await client.expenseAllocation.findMany({ where: { month } });
  const out = new Map<string, { own: Dec; above: Dec }>();
  for (const r of rows) {
    const k = `${r.level}:${r.nodeId}`;
    const cur = out.get(k) ?? { own: ZERO, above: ZERO };
    if (r.method === 'OWN') cur.own = cur.own.plus(D(r.amountBase));
    else cur.above = cur.above.plus(D(r.amountBase));
    out.set(k, cur);
  }
  return new Map([...out].map(([k, v]) => [k, { own: fixed(v.own, 2), fromAbove: fixed(v.above, 2), total: fixed(v.own.plus(v.above), 2) }]));
}

export interface NodeCostRow extends NodeCost {
  level: RowLevel;
  nodeId: string;
  name: string;
}

/** The month's cost per place, named and in the walking order (countries, warehouses, stores, products). */
/** How many expenses of the month (not cancelled) still wait for their exchange rate — they are in no cost figure until it is typed. */
export async function waitingExpenseCount(client: Client, month: string): Promise<number> {
  const from = new Date(`${month}-01T00:00:00Z`);
  const next = new Date(Date.UTC(from.getUTCFullYear(), from.getUTCMonth() + 1, 1));
  const inMonth = await client.expense.findMany({ where: { occurredOn: { gte: from, lt: next } }, select: { entryId: true } });
  if (inMonth.length === 0) return 0;
  const ids = inMonth.map((e) => e.entryId);
  const waiting = await client.journalLine.findMany({ where: { entryId: { in: ids }, account: 'EXPENSE', amountBase: null }, select: { entryId: true }, distinct: ['entryId'] });
  const gone = await reversals(client, waiting.map((w) => w.entryId));
  return waiting.filter((w) => !gone.has(w.entryId)).length;
}

export async function nodeCostRows(client: Client, month: string): Promise<NodeCostRow[]> {
  const costs = await nodeCosts(client, month);
  const tree = await loadTree(client);
  const stores = await client.storeMirror.findMany({ select: { id: true, name: true } });
  const items = await client.item.findMany({ select: { id: true, name: true } });
  const nm = names(tree, [...stores, ...items]);
  const rank = treeRank(tree);
  const levelRank: Record<string, number> = { COUNTRY: 0, WAREHOUSE: 1, STORE: 2, ITEM: 3 };
  return [...costs]
    .map(([k, v]) => {
      const [level, ...rest] = k.split(':');
      const nodeId = rest.join(':');
      return { level: level as RowLevel, nodeId, name: nm.get(nodeId) ?? '—', ...v };
    })
    .sort((a, b) => (levelRank[a.level]! - levelRank[b.level]!) || ((rank.get(a.nodeId) ?? 1e9) - (rank.get(b.nodeId) ?? 1e9)));
}
