/**
 * «أمان حسابي» (OPEN-MAP 3): a person turns the second step of the sign-in on or off for THEIR OWN account. The secret is shown once, is proved with a first code before it is kept,
 * and is stored sealed (`User.totpSealed`); turning it off asks for the password and a current code. Every change is audited (the secret never is) and the person's other sessions end.
 */
import type { PrismaClient } from '@prisma/client';
import { audit } from '../audit/log';
import { seal, unseal } from '../crypto/seal';
import { getSetting } from '../settings/settings';
import { verifyPassword } from './password';
import { destroyAllSessions } from './session';
import { newTotpSecret, otpauthUri, verifyTotp } from './totp';

export class TotpSetupError extends Error {}

export const totpIsOn = async (client: PrismaClient, userId: string): Promise<boolean> => !!(await client.user.findUnique({ where: { id: userId }, select: { totpSealed: true } }))?.totpSealed;

/** A new secret to show (not stored): the key to type into the authenticator and the address its QR would carry. */
export async function beginTotp(client: PrismaClient, userId: string): Promise<{ secret: string; uri: string }> {
  const u = await client.user.findUnique({ where: { id: userId }, select: { email: true, totpSealed: true } });
  if (!u) throw new TotpSetupError('المستخدم مو موجود');
  if (u.totpSealed) throw new TotpSetupError('الخطوة التانية شغّالة من قبل');
  const secret = newTotpSecret();
  return { secret, uri: otpauthUri(secret, u.email, await getSetting(client, 'auth.totpIssuer')) };
}

/** The first code from the authenticator proves the person holds the secret; only then it is kept. */
export async function enableTotp(client: PrismaClient, userId: string, secret: string, code: string, now = new Date()): Promise<void> {
  const u = await client.user.findUnique({ where: { id: userId }, select: { totpSealed: true } });
  if (!u) throw new TotpSetupError('المستخدم مو موجود');
  if (u.totpSealed) throw new TotpSetupError('الخطوة التانية شغّالة من قبل');
  if (!/^[A-Z2-7]{16,64}$/.test(secret) || !verifyTotp(secret, code, now.getTime())) throw new TotpSetupError('الرمز مو صح — جرّب الرمز الجديد من التطبيق');
  await client.user.update({ where: { id: userId }, data: { totpSealed: seal(secret) } });
  await audit(client, { userId, action: 'auth.totp_on', entity: 'User', entityId: userId });
  await destroyAllSessions(client, userId);
}

/** Off needs the password AND a current code (a stolen session alone cannot remove the second step). */
export async function disableTotp(client: PrismaClient, userId: string, password: string, code: string, now = new Date()): Promise<void> {
  const u = await client.user.findUnique({ where: { id: userId }, select: { totpSealed: true, passwordHash: true } });
  if (!u?.totpSealed) throw new TotpSetupError('الخطوة التانية مو شغّالة');
  if (!(await verifyPassword(password, u.passwordHash)) || !verifyTotp(unseal(u.totpSealed), code, now.getTime())) throw new TotpSetupError('كلمة المرور أو الرمز مو صح');
  await client.user.update({ where: { id: userId }, data: { totpSealed: null } });
  await audit(client, { userId, action: 'auth.totp_off', entity: 'User', entityId: userId });
  await destroyAllSessions(client, userId);
}
