import type { Prisma, PrismaClient } from '@prisma/client';
import { redact } from './redact';

type Client = PrismaClient | Prisma.TransactionClient;

export interface AuditInput {
  userId?: string | null;
  action: string;
  entity: string;
  entityId: string;
  before?: unknown;
  after?: unknown;
}

/** Append one audit row. The table refuses UPDATE and DELETE at the database level. */
export async function audit(client: Client, input: AuditInput): Promise<void> {
  await client.auditLog.create({
    data: {
      userId: input.userId ?? null,
      action: input.action,
      entity: input.entity,
      entityId: input.entityId,
      before: input.before === undefined ? undefined : (redact(input.before) as Prisma.InputJsonValue),
      after: input.after === undefined ? undefined : (redact(input.after) as Prisma.InputJsonValue),
    },
  });
}
