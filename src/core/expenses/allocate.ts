/**
 * The cascade of 02 §5.6, pure: no database, no clock. An expense is posted once, at its own level; this derives where it lands below it.
 *
 *   GENERAL → its countries · COUNTRY → its warehouses (a country with none: its stores) · WAREHOUSE → the stores linked to it · STORE → its products
 *
 * Each expense is cascaded on its own, with the method chosen for it. Each split rounds every share to `places` of the base currency and gives whatever
 * rounding leaves over to the child with the largest weight, the first in the list on a tie (`money/split.ts`), so the shares always add up to the
 * parent. BY_ORDERS / BY_SALES read the month's delivered orders / net sales of the child; with no figures at all they fall back to EQUAL and say so
 * (`fellBack`). PERCENT is the owner's table for the children of the expense's OWN level; below that the split is BY_SALES (EQUAL until there are sales).
 * Rows come back for every node the amount reaches, so the screen draws «وين بينزل هالمصروف» and a node can add up what reaches it.
 */
import { type Dec, D, ZERO, fixed, sum } from '../money/decimal';
import { split } from '../money/split';

export type Level = 'GENERAL' | 'COUNTRY' | 'WAREHOUSE' | 'STORE';
export type Method = 'EQUAL' | 'BY_ORDERS' | 'BY_SALES' | 'PERCENT';
export type RowLevel = 'COUNTRY' | 'WAREHOUSE' | 'STORE' | 'ITEM';
export const LEVELS_ORDER: Level[] = ['GENERAL', 'COUNTRY', 'WAREHOUSE', 'STORE'];

export interface Node { id: string; name: string }

export interface Tree {
  /** In the order they are listed (the first wins a rounding tie). */
  countries: Node[];
  warehouses: (Node & { countryId: string })[];
  /** Stores linked to a warehouse, by priority then name. */
  storesOfWarehouse: Record<string, Node[]>;
  /** Stores of a country (used directly when the country has no warehouse). */
  storesOfCountry: Record<string, Node[]>;
  itemsOfStore: Record<string, Node[]>;
}

/** The month's delivered orders and net sales. Missing = zero. Item keys are `${storeId}:${itemId}`. */
export interface Basis {
  storeOrders: Record<string, string>;
  storeSales: Record<string, string>;
  itemOrders: Record<string, string>;
  itemSales: Record<string, string>;
}
export const noBasis = (): Basis => ({ storeOrders: {}, storeSales: {}, itemOrders: {}, itemSales: {} });

export interface ExpenseInput {
  id: string;
  level: Level;
  countryId?: string | null;
  warehouseId?: string | null;
  storeId?: string | null;
  itemId?: string | null;
  method: Method;
  /** PERCENT: {childId: "33.5"} for the children of the expense's own level. */
  percents?: Record<string, string> | null;
  /** The expense and its commission in the base currency. */
  amountBase: string;
}

export interface AllocRow {
  expenseId: string;
  level: RowLevel;
  nodeId: string;
  parentId: string | null;
  amountBase: string;
  /** What split the parent into this node: a method, or OWN for the node the expense was posted at. */
  method: Method | 'OWN';
  basisValue: string | null;
  basisTotal: string | null;
  fellBack: boolean;
}

type Kind = RowLevel;
interface Child { kind: Kind; node: Node; stores: string[] }

const at = (m: Record<string, string>, k: string): Dec => (m[k] === undefined ? ZERO : D(m[k]));

/** The stores a node stands for, to read a basis from. */
function storesUnder(tree: Tree, kind: Kind, id: string): string[] {
  if (kind === 'STORE') return [id];
  if (kind === 'WAREHOUSE') return (tree.storesOfWarehouse[id] ?? []).map((s) => s.id);
  if (kind === 'COUNTRY') {
    const ids = new Set<string>((tree.storesOfCountry[id] ?? []).map((s) => s.id));
    for (const w of tree.warehouses) if (w.countryId === id) for (const s of tree.storesOfWarehouse[w.id] ?? []) ids.add(s.id);
    return [...ids];
  }
  return [];
}

function childrenOf(tree: Tree, parentKind: 'ROOT' | Kind, parentId: string): Child[] {
  if (parentKind === 'ROOT') return tree.countries.map((node) => ({ kind: 'COUNTRY' as const, node, stores: storesUnder(tree, 'COUNTRY', node.id) }));
  if (parentKind === 'COUNTRY') {
    const ws = tree.warehouses.filter((w) => w.countryId === parentId);
    if (ws.length) return ws.map((node) => ({ kind: 'WAREHOUSE' as const, node: { id: node.id, name: node.name }, stores: storesUnder(tree, 'WAREHOUSE', node.id) }));
    return (tree.storesOfCountry[parentId] ?? []).map((node) => ({ kind: 'STORE' as const, node, stores: [node.id] }));
  }
  if (parentKind === 'WAREHOUSE') return (tree.storesOfWarehouse[parentId] ?? []).map((node) => ({ kind: 'STORE' as const, node, stores: [node.id] }));
  if (parentKind === 'STORE') return (tree.itemsOfStore[parentId] ?? []).map((node) => ({ kind: 'ITEM' as const, node, stores: [] }));
  return [];
}

export function allocate(expenses: ExpenseInput[], tree: Tree, basis: Basis, places = 2): AllocRow[] {
  const rows: AllocRow[] = [];
  for (const e of expenses) rows.push(...cascade(e, tree, basis, places));
  return rows;
}

function cascade(e: ExpenseInput, tree: Tree, basis: Basis, places: number): AllocRow[] {
  const rows: AllocRow[] = [];
  const total = D(e.amountBase);
  if (total.isZero()) return rows;
  const push = (r: Omit<AllocRow, 'expenseId'>) => rows.push({ expenseId: e.id, ...r });

  /** Splits `amount` of `parent` over its children with `method`; returns what each child got. */
  const splitDown = (parentKind: 'ROOT' | Kind, parentId: string | null, amount: Dec, method: Method, own: boolean) => {
    const kids = childrenOf(tree, parentKind, parentId ?? '');
    if (kids.length === 0) return [] as { child: Child; amount: Dec }[];
    let used: Method = method;
    let fellBack = false;
    let weights: Dec[];
    let basisOf: (c: Child, i: number) => Dec | null;
    if (method === 'PERCENT' && own) {
      weights = kids.map((c) => D(e.percents?.[c.node.id] ?? '0'));
      basisOf = (_c, i) => weights[i]!;
    } else {
      const m: Method = method === 'PERCENT' ? 'BY_SALES' : method;
      used = m;
      const read = (c: Child): Dec => {
        if (m === 'EQUAL') return D('1');
        if (c.kind === 'ITEM') return at(m === 'BY_ORDERS' ? basis.itemOrders : basis.itemSales, `${parentId}:${c.node.id}`);
        return sum(c.stores.map((s) => at(m === 'BY_ORDERS' ? basis.storeOrders : basis.storeSales, s)));
      };
      weights = kids.map(read);
      if (m !== 'EQUAL' && weights.every((w) => w.isZero())) {
        used = 'EQUAL';
        fellBack = true;
        weights = kids.map(() => D('1'));
      }
      basisOf = (_c, i) => (used === 'EQUAL' ? null : weights[i]!);
    }
    if (weights.every((w) => w.isZero())) return [];
    const parts = split(amount, weights, places);
    const wsum = sum(weights);
    const out: { child: Child; amount: Dec }[] = [];
    kids.forEach((child, i) => {
      const part = parts[i]!;
      if (part.isZero()) return;
      const bv = basisOf(child, i);
      push({
        level: child.kind, nodeId: child.node.id, parentId, amountBase: fixed(part, 6), method: used,
        basisValue: bv === null ? null : fixed(bv, 6), basisTotal: bv === null ? null : fixed(wsum, 6), fellBack,
      });
      out.push({ child, amount: part });
    });
    return out;
  };

  const goDown = (kind: Kind, id: string, amount: Dec, own: boolean) => {
    // below the expense's own level a PERCENT table has no say: the split follows the sales
    const next = splitDown(kind, id, amount, e.method, own);
    for (const { child, amount: a } of next) goDown(child.kind, child.node.id, a, false);
  };

  const whole = D(fixed(total, places)); // the expense itself is rounded once, to the places the shares use
  switch (e.level) {
    case 'GENERAL': {
      for (const { child, amount } of splitDown('ROOT', null, whole, e.method, true)) goDown(child.kind, child.node.id, amount, false);
      break;
    }
    case 'COUNTRY': {
      if (!e.countryId) break;
      push({ level: 'COUNTRY', nodeId: e.countryId, parentId: null, amountBase: fixed(whole, 6), method: 'OWN', basisValue: null, basisTotal: null, fellBack: false });
      goDown('COUNTRY', e.countryId, whole, true);
      break;
    }
    case 'WAREHOUSE': {
      if (!e.warehouseId) break;
      push({ level: 'WAREHOUSE', nodeId: e.warehouseId, parentId: e.countryId ?? null, amountBase: fixed(whole, 6), method: 'OWN', basisValue: null, basisTotal: null, fellBack: false });
      goDown('WAREHOUSE', e.warehouseId, whole, true);
      break;
    }
    case 'STORE': {
      if (!e.storeId) break;
      push({ level: 'STORE', nodeId: e.storeId, parentId: null, amountBase: fixed(whole, 6), method: 'OWN', basisValue: null, basisTotal: null, fellBack: false });
      if (e.itemId) push({ level: 'ITEM', nodeId: e.itemId, parentId: e.storeId, amountBase: fixed(whole, 6), method: 'OWN', basisValue: null, basisTotal: null, fellBack: false });
      else goDown('STORE', e.storeId, whole, true);
      break;
    }
  }
  return rows;
}

/** The children an expense of this level splits over first (what a PERCENT table names). */
export function firstChildren(tree: Tree, e: Pick<ExpenseInput, 'level' | 'countryId' | 'warehouseId' | 'storeId'>): { kind: RowLevel; node: Node }[] {
  const kids =
    e.level === 'GENERAL' ? childrenOf(tree, 'ROOT', '')
    : e.level === 'COUNTRY' ? childrenOf(tree, 'COUNTRY', e.countryId ?? '')
    : e.level === 'WAREHOUSE' ? childrenOf(tree, 'WAREHOUSE', e.warehouseId ?? '')
    : childrenOf(tree, 'STORE', e.storeId ?? '');
  return kids.map((k) => ({ kind: k.kind, node: k.node }));
}

/** The share of a node an expense row set gives it, for a screen's «حصتها». */
export const reaching = (rows: AllocRow[], level: RowLevel, nodeId: string): Dec => sum(rows.filter((r) => r.level === level && r.nodeId === nodeId).map((r) => D(r.amountBase)));
