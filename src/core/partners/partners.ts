/**
 * Partners, shares and draws (02 §5.9). The shares are today's shares for all history; the active ones total exactly 100.00 to save. A draw is one
 * balanced ledger entry through `post()` — `EQUITY_PARTNER ← WALLET` — in the wallet's currency with its base value frozen at the day's rate; it moves
 * the wallet and never the expenses. An injection is the mirror. A draw is never blocked for being above the share: it shows as «مكسور عليه».
 * Written once; undoing a move is a reversing entry (the row stays, marked). A partner is never deleted, only stopped.
 *
 * Draws are read back from the ledger itself (the `EQUITY_PARTNER` lines of each partner), so a draw in kind written by the stock steps lands in his
 * statement by the same door.
 */
import { randomUUID } from 'node:crypto';
import type { Prisma, PrismaClient } from '@prisma/client';
import { audit } from '../audit/log';
import { type LineInput, post } from '../ledger/post';
import { reverse } from '../ledger/reverse';
import { type UnratedNote, unratedOf } from '../ledger/unrated';
import { D, ZERO, fixed } from '../money/decimal';
import { baseCurrency, dateToDay } from '../rates/rates';
import { getSetting } from '../settings/settings';
import { inTx } from '../tx';
import { assertAmount, assertRealDay } from '../wallets/dates';
import { PartnerError } from './errors';
import { type ShareRow, type StatementLines, nameKey, partnerLines, sharesProblem } from './statement';

type Client = PrismaClient | Prisma.TransactionClient;
const clean = (t: string | undefined | null) => (t ?? '').trim().replace(/\s+/g, ' ');

export interface PartnerInput {
  id?: string;
  name: string;
  sharePercent: string;
  isActive: boolean;
}

export const listPartners = (client: Client) => client.partner.findMany({ orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }] });

/**
 * Saves the partners: the rows given are added or changed (by id), the others stay as they are, and the whole list as it would stand must pass
 * `sharesProblem` — the active shares total exactly 100.00. Nobody is deleted: a partner who leaves is stopped.
 */
export function savePartners(client: Client, rows: PartnerInput[], userId: string | null) {
  return inTx(client, async (tx) => {
    const existing = await tx.partner.findMany();
    const byId = new Map(existing.map((p) => [p.id, p]));
    const merged = new Map<string, { id: string | null; name: string; sharePercent: unknown; isActive: boolean }>(
      existing.map((p) => [p.id, { id: p.id, name: p.name, sharePercent: p.sharePercent, isActive: p.isActive }])
    );
    let fresh = 0;
    for (const r of rows) {
      if (r.id && !byId.has(r.id)) throw new PartnerError('NOT_FOUND', 'الشريك مو موجود');
      merged.set(r.id ?? `new-${fresh++}`, { id: r.id ?? null, name: clean(r.name), sharePercent: r.sharePercent, isActive: r.isActive });
    }
    const list: ShareRow[] = [...merged.values()];
    const problem = sharesProblem(list);
    if (problem) throw new PartnerError('SHARES', problem.error);
    // the names are compared as a person would, the database holds them exactly: refuse a clash with a partner this save leaves alone
    const keys = new Set<string>();
    for (const m of merged.values()) {
      const k = nameKey(m.name);
      if (keys.has(k)) throw new PartnerError('SHARES', `في اسمين متشابهين: «${m.name}». غيّر واحد منهم.`);
      keys.add(k);
    }
    let order = existing.reduce((a, p) => Math.max(a, p.sortOrder), 0);
    const changed: string[] = [];
    for (const r of rows) {
      const name = clean(r.name);
      const share = fixed(D(String(r.sharePercent).trim().replace(/^\./, '0.')), 2);
      if (r.id) {
        const was = byId.get(r.id)!;
        if (was.name === name && D(was.sharePercent).equals(D(share)) && was.isActive === r.isActive) continue;
        await tx.partner.update({ where: { id: r.id }, data: { name, sharePercent: share, isActive: r.isActive } });
        changed.push(r.id);
        await audit(tx, { userId, action: 'partner.update', entity: 'Partner', entityId: r.id, before: { name: was.name, sharePercent: was.sharePercent.toString(), isActive: was.isActive }, after: { name, sharePercent: share, isActive: r.isActive } });
      } else {
        const p = await tx.partner.create({ data: { name, sharePercent: share, isActive: r.isActive, sortOrder: ++order } });
        changed.push(p.id);
        await audit(tx, { userId, action: 'partner.create', entity: 'Partner', entityId: p.id, after: { name, sharePercent: share, isActive: r.isActive } });
      }
    }
    return { changed };
  });
}

export interface NewPartnerMove {
  partnerId: string;
  kind: string;
  walletId: string;
  amount: string;
  day: string;
  storeId?: string | null;
  countryId?: string | null;
  note?: string;
}

/** A draw (`EQUITY_PARTNER ← WALLET`) or an injection (`WALLET ← EQUITY_PARTNER`), tagged with a store and a country. */
export function recordMove(client: Client, input: NewPartnerMove, userId: string | null) {
  return inTx(client, async (tx) => {
    if (input.kind !== 'DRAW' && input.kind !== 'INJECTION') throw new PartnerError('BAD_INPUT', 'اختار: سحب أو إيداع');
    const kind = input.kind;
    const partner = await tx.partner.findUnique({ where: { id: input.partnerId } });
    if (!partner) throw new PartnerError('NOT_FOUND', 'اختار الشريك');
    if (!partner.isActive) throw new PartnerError('NOT_ALLOWED', 'الشريك موقوف');
    const w = await tx.wallet.findUnique({ where: { id: input.walletId }, include: { stores: true } });
    if (!w) throw new PartnerError('NOT_FOUND', 'اختار المحفظة');
    if (!w.isActive) throw new PartnerError('NOT_ALLOWED', 'المحفظة موقوفة');
    const amount = assertAmount(input.amount, 'المبلغ', { positive: true });
    const day = await assertRealDay(tx, input.day);

    // The store: typed, else the wallet's only store, else none. The country: the store's when the ERP knows it, else the wallet's home.
    let storeId = input.storeId?.trim() || null;
    if (storeId && !(await tx.storeMirror.findFirst({ where: { id: storeId, isTest: false, goneAt: null } }))) throw new PartnerError('BAD_INPUT', 'المتجر مو موجود');
    if (!storeId && w.stores.length === 1) storeId = w.stores[0]!.storeId;
    let countryId = input.countryId?.trim() || null;
    if (!countryId && storeId) {
      const sc = (await tx.storeMirror.findUnique({ where: { id: storeId } }))?.countryId;
      if (sc && (await tx.country.findUnique({ where: { id: sc } }))) countryId = sc;
    }
    countryId ||= w.countryId;
    if (!(await tx.country.findUnique({ where: { id: countryId } }))) throw new PartnerError('BAD_INPUT', 'البلد مو موجود');

    const id = randomUUID();
    const dims = { countryId, ...(storeId ? { storeId } : {}) };
    const sign = kind === 'DRAW' ? '' : '-';
    const out = kind === 'DRAW' ? '-' : '';
    const lines: LineInput[] = [
      { account: 'EQUITY_PARTNER', amount: `${sign}${amount}`, currencyCode: w.currencyCode, partnerId: partner.id, ...dims },
      { account: 'WALLET', amount: `${out}${amount}`, currencyCode: w.currencyCode, walletId: w.id, ...dims },
    ];
    const docType = kind === 'DRAW' ? 'PARTNER_DRAW' : 'PARTNER_INJECTION';
    const { entry } = await post(tx, { key: `partner-move:${id}`, occurredOn: day, docType, docId: id, memo: clean(input.note) || undefined, createdById: userId, lines });
    const eq = entry.lines.find((l) => l.account === 'EQUITY_PARTNER')!;
    const row = await tx.partnerMove.create({
      data: {
        id, partnerId: partner.id, kind, walletId: w.id, amount, currencyCode: w.currencyCode, rate: D(eq.rate).toString(), amountBase: fixed(D(eq.amountBase).abs(), 6),
        storeId, countryId, occurredOn: new Date(`${day}T00:00:00Z`), note: clean(input.note) || null, entryId: entry.id, createdById: userId,
      },
    });
    await audit(tx, { userId, action: kind === 'DRAW' ? 'partner.draw' : 'partner.inject', entity: 'Partner', entityId: partner.id, after: { moveId: id, entryId: entry.id, amount, currency: w.currencyCode, day, storeId, countryId } });
    return row;
  });
}

/** Takes a move back with a reason: a reversing entry; the row stays on the list, marked, and counts as nothing. */
export function reverseMove(client: Client, moveId: string, reason: string, userId: string | null) {
  return inTx(client, async (tx) => {
    if (!clean(reason)) throw new PartnerError('BAD_INPUT', 'اكتب سبب العكس');
    const m = await tx.partnerMove.findUnique({ where: { id: moveId } });
    if (!m) throw new PartnerError('NOT_FOUND', 'الحركة مو موجودة');
    const r = await reverse(tx, m.entryId, reason, { userId });
    if (!r.replayed) await audit(tx, { userId, action: 'partner.reverse', entity: 'PartnerMove', entityId: m.id, after: { reason: clean(reason), reversalId: r.entry.id } });
    return r.entry;
  });
}

export interface MoveRow {
  id: string;
  partnerId: string;
  partnerName: string;
  kind: 'DRAW' | 'INJECTION';
  kindLabel: string;
  day: string;
  walletName: string;
  amount: string;
  currencyCode: string;
  amountBase: string;
  note: string | null;
  reversed: boolean;
  reverseReason: string | null;
}

export async function listMoves(client: Client, f: { partnerId?: string; take?: number; before?: string } = {}): Promise<{ rows: MoveRow[]; more: boolean }> {
  const all = await client.partnerMove.findMany({ where: f.partnerId ? { partnerId: f.partnerId } : {}, orderBy: [{ occurredOn: 'desc' }, { createdAt: 'desc' }, { id: 'desc' }] });
  let list = all;
  if (f.before) {
    const i = list.findIndex((m) => m.id === f.before);
    if (i >= 0) list = list.slice(i + 1);
  }
  const take = f.take ?? (await getSetting(client, 'partners.pageSize'));
  const page = list.slice(0, take);
  const [partners, wallets, revs] = await Promise.all([
    client.partner.findMany({ select: { id: true, name: true } }),
    client.wallet.findMany({ select: { id: true, name: true } }),
    client.journalEntry.findMany({ where: { reversalOfId: { in: page.map((m) => m.entryId) } }, select: { reversalOfId: true, memo: true } }),
  ]);
  const pn = new Map(partners.map((p) => [p.id, p.name])), wn = new Map(wallets.map((w) => [w.id, w.name]));
  const rv = new Map(revs.map((r) => [r.reversalOfId!, r.memo ?? '']));
  return {
    rows: page.map((m) => ({
      id: m.id, partnerId: m.partnerId, partnerName: pn.get(m.partnerId) ?? '—', kind: m.kind as 'DRAW' | 'INJECTION', kindLabel: m.kind === 'DRAW' ? 'سحب' : 'إيداع',
      day: dateToDay(m.occurredOn), walletName: wn.get(m.walletId) ?? '—', amount: fixed(D(m.amount), 3), currencyCode: m.currencyCode, amountBase: fixed(D(m.amountBase), 6),
      note: m.note, reversed: rv.has(m.entryId), reverseReason: rv.get(m.entryId) ?? null,
    })),
    more: list.length > take,
  };
}

/** Each partner's net draws in the base currency, from the ledger: what he took out less what he put in; reversed moves net to nothing. */
export async function drawsByPartner(client: Client): Promise<Record<string, string>> {
  const g = await client.journalLine.groupBy({ by: ['partnerId'], where: { account: 'EQUITY_PARTNER', partnerId: { not: null } }, _sum: { amountBase: true } });
  const out: Record<string, string> = {};
  for (const r of g) if (r.partnerId) out[r.partnerId] = fixed(D(r._sum.amountBase ?? ZERO), 6);
  return out;
}

export interface Statement extends StatementLines {
  baseCurrency: string;
  places: number;
  /** Fix 1d: partner lines with no rate (draws the base figure could not count). */
  needsRate: UnratedNote | null;
}

/**
 * The statement: shares × the real profit since the launch, less the draws. `netProfit` comes from the profit step (S16); null until then, and the
 * entitlements show «—». The page never invents it.
 */
export async function statementOf(client: Client, netProfit: string | null = null): Promise<Statement> {
  const [partners, draws, places, base, needsRate] = await Promise.all([
    listPartners(client),
    drawsByPartner(client),
    getSetting(client, 'partners.places'),
    baseCurrency(client),
    unratedOf(client, { account: 'EQUITY_PARTNER', partnerId: { not: null } }),
  ]);
  const lines = partnerLines({
    netProfit,
    partners: partners.map((p) => ({ id: p.id, name: p.name, sharePercent: p.sharePercent.toString(), isActive: p.isActive })),
    draws,
    places,
  });
  return { ...lines, baseCurrency: base, places, needsRate };
}

