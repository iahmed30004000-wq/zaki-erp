/**
 * The daily closing of one real wallet (02 §5.3): the book balance against the counted one, a written explanation for any difference,
 * approval by a second person. Ported rule (OMS `wallets.ts › blockingClosing`, zaki-ai-osm @ 7cc5527): a difference never goes unexplained;
 * here it is stricter — the explanation is required when the closing is recorded, so there is no unexplained row to block the next day.
 * The approver is never the recorder (`SEGREGATION_OF_DUTIES`).
 */
import type { Prisma, PrismaClient } from '@prisma/client';
import { audit } from '../audit/log';
import { type Dec, D, fixed } from '../money/decimal';
import { dateToDay, dayToDate } from '../rates/rates';
import { getSetting } from '../settings/settings';
import { inTx } from '../tx';
import { assertAmount, assertRealDay } from './dates';
import { WalletError } from './errors';
import { balanceOf } from './wallets';

type Client = PrismaClient | Prisma.TransactionClient;

export interface ClosingRow {
  walletId: string;
  walletName: string;
  currencyCode: string;
  day: string;
  /// The book balance up to the end of the day.
  book: string;
  closing: null | {
    id: string;
    counted: string;
    difference: string;
    explanation: string | null;
    recordedById: string;
    approvedById: string | null;
    approvedAt: Date | null;
  };
}

/** Every active wallet for one day: its book figure, and its closing if one was recorded. */
export async function closingRows(client: Client, day: string): Promise<ClosingRow[]> {
  const wallets = await client.wallet.findMany({ where: { isActive: true }, orderBy: { name: 'asc' } });
  const closings = await client.dailyClosing.findMany({ where: { day: dayToDate(day) } });
  const byWallet = new Map(closings.map((c) => [c.walletId, c]));
  const out: ClosingRow[] = [];
  for (const w of wallets) {
    const c = byWallet.get(w.id);
    out.push({
      walletId: w.id, walletName: w.name, currencyCode: w.currencyCode, day, book: await balanceOf(client, w, day),
      closing: c ? { id: c.id, counted: fixed(D(c.countedBalance), 3), difference: fixed(D(c.difference), 3), explanation: c.explanation, recordedById: c.recordedById, approvedById: c.approvedById, approvedAt: c.approvedAt } : null,
    });
  }
  return out;
}

export function recordClosing(client: Client, input: { walletId: string; day: string; counted: string; explanation?: string; userId: string }) {
  return inTx(client, async (tx) => {
    const w = await tx.wallet.findUnique({ where: { id: input.walletId } });
    if (!w) throw new WalletError('NOT_FOUND', 'المحفظة مو موجودة');
    if (!w.isActive) throw new WalletError('STOPPED', 'المحفظة موقوفة');
    const day = await assertRealDay(tx, input.day);
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${'closing:' + w.id + ':' + day}))`;
    if (await tx.dailyClosing.findUnique({ where: { walletId_day: { walletId: w.id, day: dayToDate(day) } } })) {
      throw new WalletError('ALREADY_DONE', 'إقفال هالمحفظة لهاليوم موجود من قبل');
    }
    const counted = D(assertAmount(input.counted, 'المبلغ المعدود'));
    const book: Dec = D(await balanceOf(tx, w, day));
    const difference = counted.minus(book);
    const explanation = (input.explanation ?? '').trim().replace(/\s+/g, ' ');
    const min = await getSetting(tx, 'closing.minExplanationChars');
    if (!difference.isZero() && explanation.length < min) {
      throw new WalletError('BAD_INPUT', `في فرق ${fixed(difference, 3)} ${w.currencyCode} بين الدفاتر والمعدود — اكتب تفسيره`);
    }
    const row = await tx.dailyClosing.create({
      data: { walletId: w.id, day: dayToDate(day), bookBalance: fixed(book, 3), countedBalance: fixed(counted, 3), difference: fixed(difference, 3), explanation: explanation || null, recordedById: input.userId },
    });
    await audit(tx, { userId: input.userId, action: 'closing.record', entity: 'DailyClosing', entityId: row.id, after: { walletId: w.id, day, book: fixed(book, 3), counted: fixed(counted, 3), difference: fixed(difference, 3) } });
    return row;
  });
}

export function approveClosing(client: Client, closingId: string, userId: string) {
  return inTx(client, async (tx) => {
    const c = await tx.dailyClosing.findUnique({ where: { id: closingId } });
    if (!c) throw new WalletError('NOT_FOUND', 'الإقفال مو موجود');
    if (c.approvedAt) return c;
    if (c.recordedById === userId) throw new WalletError('SEGREGATION_OF_DUTIES', 'اللي سجّل الإقفال ما بيقدر يوافق عليه — لازم شخص تاني');
    const row = await tx.dailyClosing.update({ where: { id: closingId }, data: { approvedById: userId, approvedAt: new Date() } });
    await audit(tx, { userId, action: 'closing.approve', entity: 'DailyClosing', entityId: closingId, after: { day: dateToDay(c.day), difference: fixed(D(c.difference), 3) } });
    return row;
  });
}
