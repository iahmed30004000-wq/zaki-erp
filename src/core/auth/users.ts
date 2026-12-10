import type { PrismaClient } from '@prisma/client';
import { audit } from '../audit/log';
import { hashPassword } from './password';
import { destroyAllSessions } from './session';

/** Create a staff user. The hash is made here and goes nowhere else. */
export async function createUserRecord(client: PrismaClient, byUserId: string, d: { name: string; email: string; password: string; roleId: string }): Promise<string> {
  const user = await client.user.create({ data: { name: d.name, email: d.email, roleId: d.roleId, passwordHash: await hashPassword(d.password) } });
  await audit(client, { userId: byUserId, action: 'user.create', entity: 'User', entityId: user.id, after: { email: d.email, roleId: d.roleId } });
  return user.id;
}

/** Set a new password, clear the lock, and end every session of that user. */
export async function setPasswordRecord(client: PrismaClient, byUserId: string, userId: string, password: string): Promise<void> {
  await client.user.update({ where: { id: userId }, data: { passwordHash: await hashPassword(password), failedLogins: 0, lockedUntil: null } });
  await destroyAllSessions(client, userId);
  await audit(client, { userId: byUserId, action: 'user.password', entity: 'User', entityId: userId });
}
