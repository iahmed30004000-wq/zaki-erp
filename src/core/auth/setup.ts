import { timingSafeEqual } from 'node:crypto';
import type { PrismaClient } from '@prisma/client';
import { audit } from '../audit/log';
import { ensureSystemRoles } from '../permissions/roles';
import { hashPassword, MIN_PASSWORD_LENGTH } from './password';

export function tokenMatches(given: string, expected: string): boolean {
  if (!expected || !given) return false;
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

export async function isSetUp(client: PrismaClient): Promise<boolean> {
  return (await client.user.count()) > 0;
}

export type SetupResult = { ok: true; userId: string } | { ok: false; error: 'closed' | 'weak' | 'email' };

/** First run only: creates the seeded roles and the owner. Closed for good once any user exists. */
export async function createOwner(client: PrismaClient, input: { name: string; email: string; password: string }): Promise<SetupResult> {
  if (input.password.length < MIN_PASSWORD_LENGTH) return { ok: false, error: 'weak' };
  const email = input.email.trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return { ok: false, error: 'email' };
  const passwordHash = await hashPassword(input.password);
  return client.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(7001)`;
    if ((await tx.user.count()) > 0) return { ok: false as const, error: 'closed' as const };
    await ensureSystemRoles(tx);
    const owner = await tx.role.findUniqueOrThrow({ where: { systemCode: 'owner' } });
    const user = await tx.user.create({ data: { email, name: input.name.trim() || 'المالك', passwordHash, roleId: owner.id } });
    await audit(tx, { userId: user.id, action: 'setup.owner', entity: 'User', entityId: user.id, after: { email } });
    return { ok: true as const, userId: user.id };
  });
}
