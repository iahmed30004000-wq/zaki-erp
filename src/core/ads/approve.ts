/**
 * Approving the days of ad spend (02 §5.8). A PENDING row counts in no total. Approving one posts ONE expense per row — type «صرف إعلانات» (or the test-products one),
 * level STORE with its product, country, store and campaign — paid from the ad account's wallet; rejecting one needs a written reason and it stays on the list, marked.
 * A test product's spend is an expense like any other and creates no stock. Rows that cannot be approved yet say why (no product, no ad-account wallet, a currency that
 * is not the wallet's) and wait for the owner; nothing is guessed.
 */
import { randomUUID } from 'node:crypto';
import type { AdSpendDay, Prisma, PrismaClient } from '@prisma/client';
import { audit } from '../audit/log';
import { createExpense } from '../expenses/expenses';
import { D, fixed } from '../money/decimal';
import { dateToDay, dayToDate } from '../rates/rates';
import { getSetting } from '../settings/settings';
import { inTx } from '../tx';
import { assertAmount, assertRealDay } from '../wallets/dates';
import { WalletError } from '../wallets/errors';
import { walletOfAccount } from './map';
import { monthOf, spreadCommission } from './spread-commission';

type Client = PrismaClient | Prisma.TransactionClient;
const clean = (t: string | undefined | null) => (t ?? '').trim().replace(/\s+/g, ' ');

export interface Approved { approved: number; skipped: { id: string; reason: string }[] }

/** Why this row cannot be approved yet, or null when it can (and the wallet that will pay for it). */
export async function readiness(tx: Client, row: AdSpendDay, fallbackWalletId?: string): Promise<{ reason: string } | { walletId: string }> {
  if (row.status !== 'PENDING') return { reason: 'القرار انتخذ من قبل' };
  if (!row.itemId) return { reason: 'بدّها ربط بمنتج' };
  if (!row.storeId) return { reason: 'ما عرفنا لأي متجر' };
  const walletId = row.walletId ?? (await walletOfAccount(tx, row.adAccountRef)) ?? fallbackWalletId ?? null;
  if (!walletId) return { reason: 'بدّها ربط بحساب إعلانات' };
  const w = await tx.wallet.findUnique({ where: { id: walletId } });
  if (!w || !w.isActive) return { reason: 'محفظة الحساب الإعلاني موقوفة' };
  if (w.kind !== 'AD_ACCOUNT') return { reason: 'المحفظة مو من نوع «حساب إعلانات»' };
  if (w.currencyCode !== row.currencyCode) return { reason: `الصرف بعملة ${row.currencyCode} وحساب الإعلانات بـ${w.currencyCode}` };
  return { walletId };
}

export function approveSpend(client: Client, ids: string[], userId: string, opts: { walletId?: string } = {}): Promise<Approved> {
  return inTx(client, async (tx) => {
    const out: Approved = { approved: 0, skipped: [] };
    const months = new Set<string>();
    const wallets = new Set<string>();
    for (const id of [...new Set(ids)]) {
      await tx.$executeRaw`SELECT id FROM ad_spend_day WHERE id = ${id} FOR UPDATE`;
      const row = await tx.adSpendDay.findUnique({ where: { id } });
      if (!row) { out.skipped.push({ id, reason: 'مو موجود' }); continue; }
      const ready = await readiness(tx, row, opts.walletId);
      if ('reason' in ready) { out.skipped.push({ id, reason: ready.reason }); continue; }
      const [item, store] = await Promise.all([tx.item.findUnique({ where: { id: row.itemId! } }), tx.storeMirror.findUnique({ where: { id: row.storeId! } })]);
      if (!item || !store) { out.skipped.push({ id, reason: 'المنتج أو المتجر مو عندنا' }); continue; }
      const typeName = item.isTest || store.isTest ? await getSetting(tx, 'ads.testExpenseType') : await getSetting(tx, 'ads.expenseType');
      const type = await tx.expenseType.findFirst({ where: { name: typeName, isActive: true } });
      if (!type) { out.skipped.push({ id, reason: `نوع المصروف «${typeName}» مو موجود` }); continue; }
      const day = dateToDay(row.day);
      const exp = await createExpense(
        tx,
        { expenseTypeId: type.id, amount: fixed(D(row.amount), 3), walletId: ready.walletId, level: 'STORE', storeId: store.id, itemId: item.id, method: 'EQUAL', day, note: `إعلان ${row.campaignRef}`, source: 'ADS', sourceRef: row.id },
        userId
      );
      await tx.adSpendDay.update({ where: { id: row.id }, data: { status: 'APPROVED', walletId: ready.walletId, expenseId: exp.id, decidedById: userId, decidedAt: new Date() } });
      months.add(monthOf(day));
      wallets.add(ready.walletId);
      out.approved++;
    }
    for (const w of wallets) for (const m of months) await spreadCommission(tx, m, w);
    await audit(tx, { userId, action: 'ads.approve', entity: 'AdSpendDay', entityId: ids.join(',').slice(0, 200), after: { approved: out.approved, skipped: out.skipped.length } });
    return out;
  });
}

export function rejectSpend(client: Client, id: string, reason: string, userId: string) {
  return inTx(client, async (tx) => {
    if (!clean(reason)) throw new WalletError('BAD_INPUT', 'اكتب سبب الرفض');
    await tx.$executeRaw`SELECT id FROM ad_spend_day WHERE id = ${id} FOR UPDATE`;
    const row = await tx.adSpendDay.findUnique({ where: { id } });
    if (!row) throw new WalletError('NOT_FOUND', 'اليوم مو موجود');
    if (row.status !== 'PENDING') throw new WalletError('NOT_ALLOWED', 'القرار انتخذ من قبل');
    await tx.adSpendDay.update({ where: { id }, data: { status: 'REJECTED', rejectReason: clean(reason), decidedById: userId, decidedAt: new Date() } });
    await audit(tx, { userId, action: 'ads.reject', entity: 'AdSpendDay', entityId: id, after: { reason: clean(reason) } });
  });
}

/** «بدّها ربط بمنتج»: the owner says what a campaign sells; it is remembered and every pending day of that campaign follows. */
export function linkCampaign(client: Client, campaignRef: string, itemId: string, userId: string) {
  return inTx(client, async (tx) => {
    if (!(await tx.item.findUnique({ where: { id: itemId } }))) throw new WalletError('NOT_FOUND', 'المنتج مو موجود');
    await tx.adCampaignMap.upsert({ where: { campaignRef }, create: { campaignRef, itemId, createdById: userId }, update: { itemId } });
    const r = await tx.adSpendDay.updateMany({ where: { campaignRef, status: 'PENDING' }, data: { itemId } });
    await audit(tx, { userId, action: 'ads.link_campaign', entity: 'AdCampaignMap', entityId: campaignRef, after: { itemId } });
    return r.count;
  });
}

/** «بدّها ربط بحساب إعلانات»: which wallet is this ad account of the order system. */
export function linkAccount(client: Client, adAccountRef: string, walletId: string, userId: string) {
  return inTx(client, async (tx) => {
    const w = await tx.wallet.findUnique({ where: { id: walletId } });
    if (!w || w.kind !== 'AD_ACCOUNT') throw new WalletError('BAD_INPUT', 'اختار محفظة من نوع «حساب إعلانات»');
    await tx.adAccountLink.upsert({ where: { adAccountRef }, create: { adAccountRef, walletId, createdById: userId }, update: { walletId } });
    await audit(tx, { userId, action: 'ads.link_account', entity: 'AdAccountLink', entityId: adAccountRef, after: { walletId } });
  });
}

export interface NewManualSpend { day: string; storeId: string; itemId: string; amount: string; adWalletId: string; note?: string }

/** A day of spend typed by hand (the second door): it waits for approval like a pulled one. */
export function addManualSpend(client: Client, input: NewManualSpend, userId: string) {
  return inTx(client, async (tx) => {
    const day = await assertRealDay(tx, input.day);
    const amount = assertAmount(input.amount, 'المبلغ', { positive: true });
    const [w, item, store] = await Promise.all([tx.wallet.findUnique({ where: { id: input.adWalletId } }), tx.item.findUnique({ where: { id: input.itemId } }), tx.storeMirror.findFirst({ where: { id: input.storeId, goneAt: null } })]);
    if (!w || w.kind !== 'AD_ACCOUNT') throw new WalletError('BAD_INPUT', 'اختار حساب إعلانات');
    if (!item) throw new WalletError('BAD_INPUT', 'اختار المنتج');
    if (!store) throw new WalletError('BAD_INPUT', 'اختار المتجر');
    const row = await tx.adSpendDay.create({
      data: { day: dayToDate(day), campaignRef: `manual:${randomUUID()}`, storeId: store.id, itemId: item.id, walletId: w.id, currencyCode: w.currencyCode, amount, source: 'MANUAL', note: clean(input.note) || null },
    });
    await audit(tx, { userId, action: 'ads.manual_spend', entity: 'AdSpendDay', entityId: row.id, after: { day, amount } });
    return row;
  });
}
