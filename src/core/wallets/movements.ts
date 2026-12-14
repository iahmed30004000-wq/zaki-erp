/**
 * Wallet movements (02 §5.3–5.4). Every movement is one balanced ledger entry through `post()`; there is no movement table to drift.
 * A hand movement of S05 is «داخل آخر»: `WALLET ← INCOME_OTHER`, tagged with a country and a store, with an optional commission
 * (`EXPENSE ← WALLET`, same entry). Expenses and partner draws land on the same lines from their own screens (S06, S07).
 * A mistake is a reversing entry with a reason, never an edit; there is no delete (the ledger refuses it).
 */
import { randomUUID } from 'node:crypto';
import type { Prisma, PrismaClient } from '@prisma/client';
import { audit } from '../audit/log';
import { type LineInput, post } from '../ledger/post';
import { reverse } from '../ledger/reverse';
import { type Dec, D, ZERO, fixed } from '../money/decimal';
import { dateToDay } from '../rates/rates';
import { getSetting } from '../settings/settings';
import { inTx } from '../tx';
import { assertAmount, assertRealDay } from './dates';
import { WalletError } from './errors';
import { MOVE_TYPES, REVERSIBLE_DOCS, docLabel, isMoveType } from './labels';

type Client = PrismaClient | Prisma.TransactionClient;
const clean = (t: string | undefined | null) => (t ?? '').trim().replace(/\s+/g, ' ');

export interface NewMovement {
  walletId: string;
  type: string;
  amount: string;
  /** The real day, «YYYY-MM-DD». */
  day: string;
  note?: string;
  storeId?: string | null;
  countryId?: string | null;
  commission?: string;
}

/** The expense type a commission is booked under: found by the name the owner keeps in the settings. */
export async function commissionTypeId(tx: Client, named?: string): Promise<string> {
  const name = named ?? (await getSetting(tx, 'wallets.transferCommissionType'));
  const t = await tx.expenseType.findFirst({ where: { name, isActive: true } });
  if (!t) throw new WalletError('BAD_INPUT', `ما في نوع مصروف اسمه «${name}» — أضفه من «أنواع المصاريف»`);
  return t.id;
}

export function recordMovement(client: Client, input: NewMovement, userId: string | null) {
  return inTx(client, async (tx) => {
    if (!isMoveType(input.type)) throw new WalletError('BAD_INPUT', 'نوع الحركة مش معروف');
    const type = MOVE_TYPES[input.type];
    const w = await tx.wallet.findUnique({ where: { id: input.walletId }, include: { stores: true } });
    if (!w) throw new WalletError('NOT_FOUND', 'المحفظة مو موجودة');
    if (!w.isActive) throw new WalletError('STOPPED', 'المحفظة موقوفة');
    const amount = assertAmount(input.amount, 'المبلغ', { positive: true });
    const commission = input.commission?.trim() ? assertAmount(input.commission, 'العمولة') : '0';
    const day = await assertRealDay(tx, input.day);

    // The store: the wallet's only store when it has one; asked for when it has several; free when it has none.
    let storeId = input.storeId?.trim() || null;
    if (storeId && !w.stores.some((s) => s.storeId === storeId)) throw new WalletError('BAD_INPUT', 'هالمتجر مو مربوط بالمحفظة');
    if (!storeId && w.stores.length === 1) storeId = w.stores[0]!.storeId;
    if (!storeId && w.stores.length > 1) throw new WalletError('BAD_INPUT', 'المحفظة مربوطة بأكتر من متجر — اختار متجر الحركة');

    // The country: typed, else the store's, else the wallet's home («محفظة أردنية بتدفع إعلان سوري» = حركة على الأردنية موسومة سوريا).
    let countryId = input.countryId?.trim() || null;
    if (!countryId && storeId) {
      // The store's country counts only when the ERP knows it (the order system's countries are imported once, on request).
      const sc = (await tx.storeMirror.findUnique({ where: { id: storeId } }))?.countryId;
      if (sc && (await tx.country.findUnique({ where: { id: sc } }))) countryId = sc;
    }
    countryId ||= w.countryId;
    if (!(await tx.country.findUnique({ where: { id: countryId } }))) throw new WalletError('BAD_INPUT', 'البلد مو موجود');

    const id = randomUUID();
    const dims = { walletId: w.id, countryId, ...(storeId ? { storeId } : {}) };
    const lines: LineInput[] = [
      { account: 'WALLET', amount, currencyCode: w.currencyCode, ...dims },
      { account: type.counter, amount: `-${amount}`, currencyCode: w.currencyCode, ...dims },
    ];
    if (!D(commission).isZero()) {
      const expenseTypeId = await commissionTypeId(tx);
      lines.push(
        { account: 'EXPENSE', amount: commission, currencyCode: w.currencyCode, expenseTypeId, isCommission: true, ...dims },
        { account: 'WALLET', amount: `-${commission}`, currencyCode: w.currencyCode, isCommission: true, ...dims }
      );
    }
    const { entry } = await post(tx, { key: `wallet-move:${id}`, occurredOn: day, docType: type.docType, docId: id, memo: clean(input.note) || undefined, createdById: userId, lines });
    await audit(tx, { userId, action: 'wallet.move', entity: 'Wallet', entityId: w.id, after: { entryId: entry.id, type: input.type, amount, commission, day, storeId, countryId } });
    return entry;
  });
}

/** Undoes one hand movement with a reason. A transfer is undone from the transfers list; an opening count is never undone. */
export function reverseMovement(client: Client, entryId: string, reason: string, userId: string | null) {
  return inTx(client, async (tx) => {
    if (!clean(reason)) throw new WalletError('BAD_INPUT', 'اكتب سبب العكس');
    const e = await tx.journalEntry.findUnique({ where: { id: entryId } });
    if (!e) throw new WalletError('NOT_FOUND', 'الحركة مو موجودة');
    if (e.reversalOfId) throw new WalletError('NOT_ALLOWED', 'هاي حركة عكس: ما بتنعكس، سجّل حركة جديدة بدالها');
    if (e.docType === 'WALLET_TRANSFER') throw new WalletError('NOT_ALLOWED', 'التحويل بينعكس من شاشة التحويلات، مرة وحدة للطرفين');
    if (e.docType === 'WALLET_OPENING') throw new WalletError('NOT_ALLOWED', 'الرصيد الافتتاحي ما بينعكس — الفرق بيتسجّل بالإقفال اليومي');
    if (!(REVERSIBLE_DOCS as readonly string[]).includes(e.docType)) throw new WalletError('NOT_ALLOWED', 'هاي الحركة بتنعكس من شاشتها');
    const r = await reverse(tx, entryId, reason, { userId });
    if (!r.replayed) await audit(tx, { userId, action: 'wallet.reverse', entity: 'JournalEntry', entityId: entryId, after: { reason: clean(reason), reversalId: r.entry.id } });
    return r.entry;
  });
}

export interface MovementRow {
  entryId: string;
  seq: string;
  day: string;
  docType: string;
  label: string;
  number: string | null;
  memo: string | null;
  /// Signed, in the wallet's currency: what this entry did to the wallet.
  net: string;
  /// Part of the net that is a commission (always out), shown beside it.
  commission: string;
  /// The balance after this entry, counting everything up to it in date order.
  balanceAfter: string;
  rate: string;
  storeId: string | null;
  countryId: string | null;
  reversed: boolean;
  isReversal: boolean;
  reversible: boolean;
}

export interface MovementFilter {
  from?: string;
  to?: string;
  /** A document type, or `OUT` / `IN`. */
  kind?: string;
  storeId?: string;
  countryId?: string;
  take?: number;
  /** Rows older than this entry (by seq) — the next page. */
  before?: string;
}

/** The wallet's movements, newest first, each with the balance after it. The running balance is computed over the whole history before any filter. */
export async function listMovements(client: Client, walletId: string, f: MovementFilter = {}): Promise<{ rows: MovementRow[]; more: boolean }> {
  const lines = await client.journalLine.findMany({
    where: { account: 'WALLET', walletId },
    include: { entry: { include: { reversedBy: { select: { id: true } } } } },
  });
  const byEntry = new Map<string, typeof lines>();
  for (const l of lines) byEntry.set(l.entryId, [...(byEntry.get(l.entryId) ?? []), l]);
  const entries = [...byEntry.values()].map((ls) => ({ e: ls[0]!.entry, ls }));
  entries.sort((a, b) => (a.e.occurredOn.getTime() - b.e.occurredOn.getTime()) || (a.e.seq < b.e.seq ? -1 : a.e.seq > b.e.seq ? 1 : 0));
  let running: Dec = ZERO;
  const all: MovementRow[] = entries.map(({ e, ls }) => {
    const net = ls.reduce((a, l) => a.plus(D(l.amount)), ZERO);
    const commission = ls.filter((l) => l.isCommission).reduce((a, l) => a.plus(D(l.amount)), ZERO);
    running = running.plus(net);
    const main = ls.find((l) => !l.isCommission) ?? ls[0]!;
    return {
      entryId: e.id, seq: String(e.seq), day: dateToDay(e.occurredOn), docType: e.docType,
      label: docLabel(e.docType, net.isNegative() ? 'OUT' : 'IN'), number: e.number, memo: e.memo,
      net: fixed(net, 3), commission: fixed(commission.abs(), 3), balanceAfter: fixed(running, 3), rate: main.rate === null ? '—' : D(main.rate).toString(),
      storeId: main.storeId, countryId: main.countryId, reversed: !!e.reversedBy, isReversal: !!e.reversalOfId,
      reversible: (REVERSIBLE_DOCS as readonly string[]).includes(e.docType) && !e.reversedBy && !e.reversalOfId,
    };
  });
  let rows = all.slice().reverse();
  if (f.from) rows = rows.filter((r) => r.day >= f.from!);
  if (f.to) rows = rows.filter((r) => r.day <= f.to!);
  if (f.kind === 'IN') rows = rows.filter((r) => !D(r.net).isNegative());
  else if (f.kind === 'OUT') rows = rows.filter((r) => D(r.net).isNegative());
  else if (f.kind) rows = rows.filter((r) => r.docType === f.kind);
  if (f.storeId) rows = rows.filter((r) => r.storeId === f.storeId);
  if (f.countryId) rows = rows.filter((r) => r.countryId === f.countryId);
  if (f.before) {
    const i = rows.findIndex((r) => r.seq === f.before);
    rows = i < 0 ? rows : rows.slice(i + 1);
  }
  const take = f.take ?? (await getSetting(client, 'wallets.pageSize'));
  return { rows: rows.slice(0, take), more: rows.length > take };
}

export interface Explained {
  opening: string;
  in: string;
  out: string;
  balance: string;
  inCount: number;
  outCount: number;
}

/** «كيف انحسب؟»: opening + in − out, with the counts, from the same lines the balance is. */
export async function explainBalance(client: Client, walletId: string): Promise<Explained> {
  const lines = await client.journalLine.findMany({ where: { account: 'WALLET', walletId }, include: { entry: { select: { docType: true } } } });
  let opening: Dec = ZERO, inn: Dec = ZERO, out: Dec = ZERO;
  let inCount = 0, outCount = 0;
  for (const l of lines) {
    const a = D(l.amount);
    if (l.entry.docType === 'WALLET_OPENING') opening = opening.plus(a);
    else if (a.isNegative()) { out = out.plus(a.abs()); outCount++; }
    else { inn = inn.plus(a); inCount++; }
  }
  return { opening: fixed(opening, 3), in: fixed(inn, 3), out: fixed(out, 3), balance: fixed(opening.plus(inn).minus(out), 3), inCount, outCount };
}
