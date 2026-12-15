/**
 * The commission of an ad account's top-ups belongs to the products that account paid for (02 §5.8): each month, the commissions of that account's top-ups are
 * split over its APPROVED spend rows of the month by amount (`money/split`, remainder to the largest, so the parts add up to the commission exactly) and tagged like
 * them — product, store, country. The ledger keeps the commission as it was booked; these rows are derived and rebuilt whenever a top-up or an approval changes.
 */
import type { Prisma, PrismaClient } from '@prisma/client';
import { D, ZERO, fixed, sum } from '../money/decimal';
import { split } from '../money/split';
import { dayToDate } from '../rates/rates';
import { inTx } from '../tx';
import { countryOfStore } from '../statements/apply';

type Client = PrismaClient | Prisma.TransactionClient;

export const monthOf = (day: string) => day.slice(0, 7);

/** What the month's top-ups of this account charged, in the base currency (a reversed top-up charges nothing; a commission still waiting for its rate is not counted yet). */
export async function commissionOfMonth(tx: Client, month: string, adWalletId: string): Promise<ReturnType<typeof D>> {
  const from = new Date(`${month}-01T00:00:00Z`);
  const next = new Date(Date.UTC(from.getUTCFullYear(), from.getUTCMonth() + 1, 1));
  const tops = await tx.adTopUp.findMany({ where: { adWalletId, occurredOn: { gte: from, lt: next } }, select: { transferId: true } });
  if (tops.length === 0) return ZERO;
  const transfers = await tx.walletTransfer.findMany({ where: { id: { in: tops.map((t) => t.transferId) } }, select: { entryId: true } });
  const entryIds = transfers.map((t) => t.entryId);
  const reversed = new Set((await tx.journalEntry.findMany({ where: { reversalOfId: { in: entryIds } }, select: { reversalOfId: true } })).map((r) => r.reversalOfId));
  const live = entryIds.filter((id) => !reversed.has(id));
  if (live.length === 0) return ZERO;
  const lines = await tx.journalLine.findMany({ where: { entryId: { in: live }, account: 'EXPENSE', isCommission: true }, select: { amountBase: true } });
  // a commission paid from a wallet with no rate yet has no base figure: it joins the split when the rating pass rates it (which spreads the month again)
  return sum(lines.filter((l) => l.amountBase !== null).map((l) => D(l.amountBase!)));
}

export function spreadCommission(client: Client, month: string, adWalletId: string) {
  return inTx(client, async (tx) => {
    await tx.adCommissionShare.deleteMany({ where: { month, adWalletId } });
    const total = await commissionOfMonth(tx, month, adWalletId);
    if (!total.greaterThan(ZERO)) return 0;
    const from = new Date(`${month}-01T00:00:00Z`);
    const next = new Date(Date.UTC(from.getUTCFullYear(), from.getUTCMonth() + 1, 1));
    const rows = await tx.adSpendDay.findMany({ where: { walletId: adWalletId, status: 'APPROVED', day: { gte: dayToDate(`${month}-01`), lt: next } }, orderBy: [{ day: 'asc' }, { id: 'asc' }] });
    if (rows.length === 0) return 0;
    const live = rows.filter((r) => D(r.amount).greaterThan(ZERO));
    if (live.length === 0) return 0;
    const parts = split(total, live.map((r) => D(r.amount)), 6);
    for (const [i, r] of live.entries()) {
      const country = r.storeId ? await countryOfStore(tx, r.storeId) : undefined;
      await tx.adCommissionShare.create({ data: { month, adWalletId, spendDayId: r.id, itemId: r.itemId, storeId: r.storeId, countryId: country ?? null, amountBase: fixed(parts[i]!, 6) } });
    }
    return live.length;
  });
}
