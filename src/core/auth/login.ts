import type { PrismaClient } from '@prisma/client';
import { audit } from '../audit/log';
import { getSetting } from '../settings/settings';
import { DUMMY_HASH, verifyPassword } from './password';
import { verifyTotp } from './totp';
import { unseal } from '../crypto/seal';

export type LoginResult =
  | { ok: true; userId: string }
  | { ok: false; reason: 'bad' }
  | { ok: false; reason: 'locked'; seconds: number }
  | { ok: false; reason: 'totp' }
  | { ok: false; reason: 'badcode' };

export interface LoginInput {
  email: string;
  password: string;
  code?: string;
}

/**
 * Wrong email and wrong password look the same and cost the same. Failures are counted on the user row;
 * after `auth.maxFailures` the account waits `auth.lockSeconds` (a countdown on the login screen).
 */
export async function attemptLogin(client: PrismaClient, input: LoginInput, now: Date = new Date()): Promise<LoginResult> {
  const email = input.email.trim().toLowerCase();
  const user = await client.user.findUnique({ where: { email } });
  if (!user || user.status !== 'ACTIVE') {
    await verifyPassword(input.password, DUMMY_HASH);
    return { ok: false, reason: 'bad' };
  }
  if (user.lockedUntil && user.lockedUntil > now) {
    return { ok: false, reason: 'locked', seconds: Math.ceil((user.lockedUntil.getTime() - now.getTime()) / 1000) };
  }

  const maxFailures = await getSetting(client, 'auth.maxFailures');
  const lockSeconds = await getSetting(client, 'auth.lockSeconds');

  const fail = async (reason: 'bad' | 'badcode'): Promise<LoginResult> => {
    // Counted by the database in one step: tries sent at the same moment each count (a count read first and written
    // back let two of them write the same number, so many tries at once never locked).
    const { failedLogins: failed } = await client.user.update({ where: { id: user.id }, data: { failedLogins: { increment: 1 } }, select: { failedLogins: true } });
    if (failed >= maxFailures) {
      const until = new Date(now.getTime() + lockSeconds * 1000);
      await client.user.update({ where: { id: user.id }, data: { failedLogins: 0, lockedUntil: until } });
      await audit(client, { userId: user.id, action: 'auth.locked', entity: 'User', entityId: user.id });
      return { ok: false, reason: 'locked', seconds: lockSeconds };
    }
    return { ok: false, reason };
  };

  if (!(await verifyPassword(input.password, user.passwordHash))) return fail('bad');

  if (user.totpSealed) {
    if (!input.code) return { ok: false, reason: 'totp' };
    if (!verifyTotp(unseal(user.totpSealed), input.code, now.getTime())) return fail('badcode');
  }

  await client.user.update({ where: { id: user.id }, data: { failedLogins: 0, lockedUntil: null } });
  await audit(client, { userId: user.id, action: 'auth.login', entity: 'User', entityId: user.id });
  return { ok: true, userId: user.id };
}
