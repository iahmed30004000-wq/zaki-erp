import { createHash, randomBytes } from 'node:crypto';
import type { PrismaClient } from '@prisma/client';
import { getSetting } from '../settings/settings';

export const SESSION_COOKIE = 'erp_session';

export function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

/** The browser holds a random token; the database holds only its hash. */
export async function createSession(client: PrismaClient, userId: string, now: Date = new Date()): Promise<{ token: string; expiresAt: Date }> {
  const days = await getSetting(client, 'auth.sessionDays');
  const token = randomBytes(32).toString('base64url');
  const expiresAt = new Date(now.getTime() + days * 86_400_000);
  await client.session.create({ data: { userId, tokenHash: hashToken(token), expiresAt } });
  return { token, expiresAt };
}

export async function findSession(client: PrismaClient, token: string, now: Date = new Date()) {
  const row = await client.session.findUnique({ where: { tokenHash: hashToken(token) } });
  if (!row || row.expiresAt <= now) return null;
  return row;
}

export async function destroySession(client: PrismaClient, token: string): Promise<void> {
  await client.session.deleteMany({ where: { tokenHash: hashToken(token) } });
}

export async function destroyAllSessions(client: PrismaClient, userId: string): Promise<void> {
  await client.session.deleteMany({ where: { userId } });
}
