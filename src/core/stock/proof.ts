/**
 * The proof of a receipt (ported rule: Workspace `manufacturing-proof.ts`): a photo of the receipt, or a written reason for having none. The photo is kept
 * as it was sent, written once, served only to a person who may see stock.
 */
import type { Prisma, PrismaClient } from '@prisma/client';
import { getSetting } from '../settings/settings';
import { StockError } from './errors';

type Client = PrismaClient | Prisma.TransactionClient;

/** The kinds of picture a phone sends; anything else is refused (a page, a script). */
export const PROOF_MIMES = ['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif'] as const;

export async function saveProof(client: Client, file: { name: string; mime: string; bytes: Uint8Array }, userId: string | null): Promise<string> {
  if (!(PROOF_MIMES as readonly string[]).includes(file.mime)) throw new StockError('BAD_INPUT', 'الصورة لازم تكون صورة عادية (jpg أو png أو webp)');
  if (file.bytes.length === 0) throw new StockError('BAD_INPUT', 'الملف فاضي');
  const maxKb = await getSetting(client, 'stock.proofMaxKb');
  if (file.bytes.length > maxKb * 1024) throw new StockError('BAD_INPUT', `الصورة كبيرة — الحد الأقصى ${maxKb} كيلو`);
  const row = await client.proofFile.create({ data: { name: file.name.slice(0, 120), mime: file.mime, size: file.bytes.length, data: Buffer.from(file.bytes), createdById: userId } });
  return row.id;
}

export async function readProof(client: Client, id: string) {
  return client.proofFile.findUnique({ where: { id } });
}
