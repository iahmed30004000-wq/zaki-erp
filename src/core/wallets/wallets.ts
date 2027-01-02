/**
 * Wallets (02 §5.3): money that really exists somewhere, created once in the ERP, linked to a home country and to one or several stores.
 * The balance is never stored: it is the sum of the wallet's WALLET ledger lines in its own currency (`walletBalance`).
 * Nothing is deleted: a wallet is stopped (only at zero) and keeps its history.
 */
import type { Prisma, PrismaClient } from '@prisma/client';
import { audit } from '../audit/log';
import { mirrorWallet } from '../links/mirror';
import { walletBalance } from '../ledger/balance';
import { type UnratedNote, unratedOf } from '../ledger/unrated';
import { type Dec, D, ZERO, fixed } from '../money/decimal';
import { isCode, normCode } from '../rates/rates';
import { inTx } from '../tx';
import { WalletError } from './errors';
import { WALLET_KINDS, type WalletKind } from './labels';

type Client = PrismaClient | Prisma.TransactionClient;
const clean = (t: string | undefined | null) => (t ?? '').trim().replace(/\s+/g, ' ');

export interface NewWallet {
  name: string;
  currencyCode: string;
  kind: WalletKind;
  countryId: string;
  storeIds?: string[];
}

/** A store gone from the order system can no longer be newly linked; a link the wallet already holds may stay (`keep`). */
async function checkStores(tx: Prisma.TransactionClient, storeIds: string[], keep: string[] = []): Promise<string[]> {
  const ids = [...new Set(storeIds.map((s) => s.trim()).filter(Boolean))];
  if (ids.length) {
    const found = await tx.storeMirror.count({ where: { id: { in: ids }, OR: [{ goneAt: null }, { id: { in: keep } }] } });
    if (found !== ids.length) throw new WalletError('BAD_INPUT', 'في متجر مو موجود بقائمة المتاجر');
  }
  return ids;
}

export function createWallet(client: Client, input: NewWallet, userId: string | null) {
  return inTx(client, async (tx) => {
    const name = clean(input.name);
    if (!name) throw new WalletError('BAD_INPUT', 'اكتب اسم المحفظة');
    const currencyCode = normCode(input.currencyCode);
    if (!isCode(currencyCode)) throw new WalletError('BAD_INPUT', 'اكتب رمز العملة (3 أحرف مثل USD)');
    if (!WALLET_KINDS.includes(input.kind)) throw new WalletError('BAD_INPUT', 'نوع المحفظة مش معروف');
    const country = await tx.country.findUnique({ where: { id: input.countryId } });
    if (!country?.isActive) throw new WalletError('BAD_INPUT', 'البلد مو موجود أو موقوف');
    if (await tx.wallet.findUnique({ where: { name } })) throw new WalletError('BAD_INPUT', 'فيه محفظة بهالاسم');
    const stores = await checkStores(tx, input.storeIds ?? []);
    const w = await tx.wallet.create({
      data: { name, currencyCode, kind: input.kind, countryId: country.id, createdById: userId, stores: { create: stores.map((storeId) => ({ storeId })) } },
    });
    await audit(tx, { userId, action: 'wallet.create', entity: 'Wallet', entityId: w.id, after: { name, currencyCode, kind: input.kind, countryId: country.id, stores } });
    await mirrorWallet(tx, w.id);
    return w;
  });
}

/** The currency never changes (the balance is in it); the name, kind and home country may. */
export function updateWallet(client: Client, id: string, patch: { name?: string; kind?: WalletKind; countryId?: string }, userId: string | null) {
  return inTx(client, async (tx) => {
    const before = await tx.wallet.findUnique({ where: { id } });
    if (!before) throw new WalletError('NOT_FOUND', 'المحفظة مو موجودة');
    const data: Prisma.WalletUncheckedUpdateInput = {};
    if (patch.name !== undefined) {
      const name = clean(patch.name);
      if (!name) throw new WalletError('BAD_INPUT', 'اكتب اسم المحفظة');
      const same = await tx.wallet.findUnique({ where: { name } });
      if (same && same.id !== id) throw new WalletError('BAD_INPUT', 'فيه محفظة بهالاسم');
      data.name = name;
    }
    if (patch.kind !== undefined) {
      if (!WALLET_KINDS.includes(patch.kind)) throw new WalletError('BAD_INPUT', 'نوع المحفظة مش معروف');
      data.kind = patch.kind;
    }
    if (patch.countryId !== undefined) {
      const c = await tx.country.findUnique({ where: { id: patch.countryId } });
      if (!c?.isActive) throw new WalletError('BAD_INPUT', 'البلد مو موجود أو موقوف');
      data.countryId = c.id;
    }
    await tx.wallet.update({ where: { id }, data });
    await audit(tx, { userId, action: 'wallet.update', entity: 'Wallet', entityId: id, before: { name: before.name, kind: before.kind, countryId: before.countryId }, after: data });
    await mirrorWallet(tx, id);
  });
}

/** Replaces the stores the wallet serves. A movement already tagged with a store keeps its tag. */
export function setWalletStores(client: Client, id: string, storeIds: string[], userId: string | null) {
  return inTx(client, async (tx) => {
    const w = await tx.wallet.findUnique({ where: { id }, include: { stores: true } });
    if (!w) throw new WalletError('NOT_FOUND', 'المحفظة مو موجودة');
    const have = w.stores.map((s) => s.storeId);
    const wanted = await checkStores(tx, storeIds, have);
    const add = wanted.filter((s) => !have.includes(s));
    const drop = have.filter((s) => !wanted.includes(s));
    if (drop.length) await tx.walletStoreLink.deleteMany({ where: { walletId: id, storeId: { in: drop } } });
    if (add.length) await tx.walletStoreLink.createMany({ data: add.map((storeId) => ({ walletId: id, storeId })) });
    if (add.length || drop.length) await audit(tx, { userId, action: 'wallet.stores', entity: 'Wallet', entityId: id, before: { stores: have }, after: { stores: wanted } });
    if (add.length || drop.length) await mirrorWallet(tx, id);
  });
}

export function setWalletActive(client: Client, id: string, active: boolean, userId: string | null) {
  return inTx(client, async (tx) => {
    const w = await tx.wallet.findUnique({ where: { id } });
    if (!w) throw new WalletError('NOT_FOUND', 'المحفظة مو موجودة');
    if (w.isActive === active) return;
    if (!active) {
      const bal = D((await walletBalance(tx, id))[w.currencyCode] ?? '0');
      if (!bal.isZero()) throw new WalletError('HAS_BALANCE', `ما بتنوقف المحفظة وفيها رصيد ${fixed(bal, 3)} ${w.currencyCode} — حوّله أو صفّره أول`);
    }
    await tx.wallet.update({ where: { id }, data: { isActive: active } });
    await audit(tx, { userId, action: active ? 'wallet.restore' : 'wallet.stop', entity: 'Wallet', entityId: id, before: { isActive: w.isActive }, after: { isActive: active } });
    await mirrorWallet(tx, id);
  });
}

/** The balance of a wallet in its own currency, as a string with three places. */
export async function balanceOf(client: Client, w: { id: string; currencyCode: string }, upTo?: string): Promise<string> {
  return (await walletBalance(client, w.id, upTo))[w.currencyCode] ?? '0.000';
}

export interface WalletFilter {
  countryId?: string;
  storeId?: string;
  currencyCode?: string;
  kind?: string;
  includeStopped?: boolean;
}

export interface WalletRow {
  id: string;
  name: string;
  currencyCode: string;
  kind: WalletKind;
  countryId: string;
  isActive: boolean;
  stores: { id: string; name: string }[];
  /// The real balance: everything on the wallet, whatever the filter.
  balance: string;
  /// Only under a country or store filter: the sum of the lines tagged with it («حركة المتجر على هالمحفظة»).
  filtered: string | null;
  /// One real account may serve several countries (owner, 2/1/2027): its countries (home, its stores', and any its lines carry), each with the
  /// balance its lines hold, in the wallet's currency. Lines with no country are under the home country. They add up to `balance`.
  countries: { id: string; name: string; balance: string }[];
}

/** The wallets a filter shows, each with its real balance and — under a filter — the movement that filter holds. */
export async function listWallets(client: Client, f: WalletFilter): Promise<WalletRow[]> {
  const where: Prisma.WalletWhereInput = {};
  if (!f.includeStopped) where.isActive = true;
  if (f.currencyCode) where.currencyCode = normCode(f.currencyCode);
  if (f.kind) where.kind = f.kind;
  const rows = await client.wallet.findMany({ where, orderBy: { name: 'asc' }, include: { stores: true } });
  const stores = await client.storeMirror.findMany({ select: { id: true, name: true, countryId: true } });
  const storeNames = new Map(stores.map((s) => [s.id, s.name]));
  const storeCountry = new Map(stores.map((s) => [s.id, s.countryId]));
  const countryNames = new Map((await client.country.findMany({ select: { id: true, name: true } })).map((c) => [c.id, c.name]));
  // the balance of every wallet split by the country its lines carry, in one read
  const byCountry = await client.journalLine.groupBy({ by: ['walletId', 'countryId', 'currencyCode'], where: { account: 'WALLET', walletId: { in: rows.map((w) => w.id) } }, _sum: { amount: true } });
  const out: WalletRow[] = [];
  for (const w of rows) {
    const balance = await balanceOf(client, w);
    let filtered: string | null = null;
    if (f.storeId || f.countryId) {
      const r = await client.journalLine.aggregate({
        where: { account: 'WALLET', walletId: w.id, ...(f.storeId ? { storeId: f.storeId } : {}), ...(f.countryId ? { countryId: f.countryId } : {}) },
        _sum: { amount: true },
        _count: true,
      });
      filtered = fixed(r._sum.amount ? D(r._sum.amount) : ZERO, 3);
      const related = (f.storeId ? w.stores.some((s) => s.storeId === f.storeId) : false) || (f.countryId ? w.countryId === f.countryId : false) || r._count > 0;
      if (!related) continue;
    }
    out.push({
      id: w.id, name: w.name, currencyCode: w.currencyCode, kind: w.kind as WalletKind, countryId: w.countryId, isActive: w.isActive,
      stores: w.stores.map((s) => ({ id: s.storeId, name: storeNames.get(s.storeId) ?? '—' })), balance, filtered,
      countries: countriesOf(w, byCountry.filter((g) => g.walletId === w.id && g.currencyCode === w.currencyCode), storeCountry, countryNames),
    });
  }
  return out;
}

/** A wallet's countries with the balance each holds: the home country first, then the rest by name. Only in the wallet's own currency (its lines are). */
function countriesOf(
  w: { countryId: string; currencyCode: string; stores: { storeId: string }[] },
  groups: { countryId: string | null; _sum: { amount: Prisma.Decimal | null } }[],
  storeCountry: Map<string, string | null>,
  names: Map<string, string>,
): WalletRow['countries'] {
  const sums = new Map<string, Dec>();
  const add = (id: string, v: Dec) => sums.set(id, (sums.get(id) ?? ZERO).plus(v));
  add(w.countryId, ZERO);
  for (const s of w.stores) { const c = storeCountry.get(s.storeId); if (c && names.has(c)) add(c, ZERO); }
  for (const g of groups) add(g.countryId ?? w.countryId, g._sum.amount ? D(g._sum.amount) : ZERO);
  return [...sums]
    .map(([id, v]) => ({ id, name: names.get(id) ?? '—', balance: fixed(v, 3) }))
    .sort((a, b) => (a.id === w.countryId ? -1 : b.id === w.countryId ? 1 : a.name.localeCompare(b.name, 'ar')));
}

/**
 * «ضمّها لمحفظة تانية» (owner, 2/1/2027): two wallets that are one real account become one. The stores of the first move to the second and the first
 * is stopped — only when its balance is zero (move the money first with a transfer). Nothing of the ledger is merged or moved: every movement keeps its
 * wallet, and the stopped one stays readable.
 */
export function joinWallets(client: Client, input: { fromId: string; intoId: string }, userId: string | null) {
  return inTx(client, async (tx) => {
    if (input.fromId === input.intoId) throw new WalletError('BAD_INPUT', 'اختار محفظة تانية');
    // both rows locked in one order, so two joins the other way round cannot both pass
    await tx.$executeRaw`SELECT id FROM wallet WHERE id IN (${input.fromId}, ${input.intoId}) ORDER BY id FOR UPDATE`;
    const [from, into] = await Promise.all([
      tx.wallet.findUnique({ where: { id: input.fromId }, include: { stores: true } }),
      tx.wallet.findUnique({ where: { id: input.intoId }, include: { stores: true } }),
    ]);
    if (!from || !into) throw new WalletError('NOT_FOUND', 'المحفظة مو موجودة');
    if (!from.isActive || !into.isActive) throw new WalletError('NOT_ALLOWED', 'المحفظتين لازم يكونوا شغّالين');
    if (from.currencyCode !== into.currencyCode) throw new WalletError('BAD_INPUT', `«${from.name}» بـ${from.currencyCode} و«${into.name}» بـ${into.currencyCode} — الحساب الواحد إلو عملة وحدة`);
    const bal = D((await walletBalance(tx, from.id))[from.currencyCode] ?? '0');
    if (!bal.isZero()) throw new WalletError('HAS_BALANCE', `«${from.name}» فيها ${fixed(bal, 3)} ${from.currencyCode} — حوّلها لـ«${into.name}» أول، وبعدين ضمّها`);
    const have = new Set(into.stores.map((s) => s.storeId));
    const moving = from.stores.map((s) => s.storeId);
    const add = moving.filter((s) => !have.has(s));
    if (add.length) await tx.walletStoreLink.createMany({ data: add.map((storeId) => ({ walletId: into.id, storeId })) });
    if (moving.length) await tx.walletStoreLink.deleteMany({ where: { walletId: from.id } });
    await tx.wallet.update({ where: { id: from.id }, data: { isActive: false } });
    await audit(tx, { userId, action: 'wallet.join', entity: 'Wallet', entityId: from.id, before: { stores: moving, isActive: true }, after: { into: into.id, stores: [], isActive: false } });
    if (add.length) await audit(tx, { userId, action: 'wallet.stores', entity: 'Wallet', entityId: into.id, before: { stores: [...have] }, after: { stores: [...have, ...add], joinedFrom: from.id } });
    await mirrorWallet(tx, into.id);
    await mirrorWallet(tx, from.id);
    return { into: into.id, moved: add.length };
  });
}

export interface Totals {
  /** In the base currency, at each line's own frozen rate. */
  base: string;
  /** Per currency, in that currency. */
  perCurrency: { currencyCode: string; amount: string }[];
  /** Fix 1d: wallet lines the base figure could not count (no rate yet). The per-currency amounts are whole. */
  needsRate: UnratedNote | null;
}

/** The sum of the shown wallets' balances; under a store or country filter, of the movement that filter holds. */
export async function totalsOf(client: Client, walletIds: string[], dims: { storeId?: string; countryId?: string } = {}): Promise<Totals> {
  if (walletIds.length === 0) return { base: '0.000000', perCurrency: [], needsRate: null };
  const where = { account: 'WALLET', walletId: { in: walletIds }, ...(dims.storeId ? { storeId: dims.storeId } : {}), ...(dims.countryId ? { countryId: dims.countryId } : {}) };
  const [all, per, needsRate] = await Promise.all([
    client.journalLine.aggregate({ where, _sum: { amountBase: true } }),
    client.journalLine.groupBy({ by: ['currencyCode'], where, _sum: { amount: true }, orderBy: { currencyCode: 'asc' } }),
    unratedOf(client, where),
  ]);
  const zero: Dec = ZERO;
  return {
    base: fixed(all._sum.amountBase ? D(all._sum.amountBase) : zero, 6),
    perCurrency: per.map((r) => ({ currencyCode: r.currencyCode, amount: fixed(r._sum.amount ? D(r._sum.amount) : zero, 3) })),
    needsRate,
  };
}
