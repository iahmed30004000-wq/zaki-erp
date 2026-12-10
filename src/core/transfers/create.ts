/**
 * «نقل جديد» (02 §4.6): from, to, lines (item, colour or size, quantity) and costs. Saved as a DRAFT it holds nothing and pays nothing; sent, it takes the
 * units out of the oldest lots of the sending warehouse and puts their value on the road (`send.ts`).
 */
import type { Prisma, PrismaClient } from '@prisma/client';
import { audit } from '../audit/log';
import { type CostLineInput, checkLine } from '../stock/cost-lines';
import { getSetting } from '../settings/settings';
import { inTx } from '../tx';
import { type LineInput0, TRANSFER_NUMBER, checkLines, checkWarehouses } from './common';
import { sendInTx } from './send';

type Client = PrismaClient | Prisma.TransactionClient;

export interface TransferInput {
  fromWarehouseId: string;
  toWarehouseId: string;
  lines: LineInput0[];
  costs?: CostLineInput[];
  note?: string;
}

export function createTransfer(client: Client, input: TransferInput, userId: string, opts: { send: boolean }) {
  return inTx(client, async (tx) => {
    await checkWarehouses(tx, input.fromWarehouseId, input.toWarehouseId);
    const lines = await checkLines(tx, input.lines);
    for (const c of input.costs ?? []) await checkLine(tx, c);
    const [{ n }] = await tx.$queryRaw<{ n: bigint }[]>`SELECT nextval('transfer_number_seq') AS n`;
    const number = TRANSFER_NUMBER(await getSetting(tx, 'transfers.numberPrefix'), n);
    const t = await tx.transfer.create({
      data: {
        number, fromWarehouseId: input.fromWarehouseId, toWarehouseId: input.toWarehouseId, status: 'DRAFT', note: input.note?.trim() || null, createdById: userId,
        draftCosts: (input.costs ?? []).length ? (input.costs as unknown as Prisma.InputJsonValue) : undefined,
        lines: { create: lines.map((l) => ({ itemId: l.itemId, itemVariantId: l.itemVariantId, qtySent: l.qty })) },
      },
    });
    await audit(tx, { userId, action: 'transfer.create', entity: 'Transfer', entityId: t.id, after: { number, from: t.fromWarehouseId, to: t.toWarehouseId, lines: lines.length, send: opts.send } });
    if (opts.send) await sendInTx(tx, t.id, userId);
    return { id: t.id, number };
  });
}
