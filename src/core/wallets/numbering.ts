import type { Prisma } from '@prisma/client';
import { getSetting } from '../settings/settings';

/** The next transfer number: the owner's prefix and six digits from a database sequence, so two people never get the same one. */
export async function nextTransferNumber(tx: Prisma.TransactionClient): Promise<string> {
  const [row] = await tx.$queryRaw<{ n: bigint }[]>`SELECT nextval('wallet_transfer_number_seq') AS n`;
  const prefix = await getSetting(tx, 'wallets.transferPrefix');
  return `${prefix}${String(row!.n).padStart(6, '0')}`;
}
