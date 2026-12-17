import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { attemptLogin } from '@/core/auth/login';
import { createUserRecord } from '@/core/auth/users';
import { TotpSetupError, beginTotp, disableTotp, enableTotp, totpIsOn } from '@/core/auth/totp-setup';
import { totpAt } from '@/core/auth/totp';
import { createSession } from '@/core/auth/session';
import { hasDb, makeDb } from '../helpers/tempdb';

vi.stubEnv('ENCRYPTION_KEY', 'ab'.repeat(32));

describe.runIf(hasDb)('«أمان حسابي»: the second step of the sign-in (real Postgres)', () => {
  let h: NonNullable<Awaited<ReturnType<typeof makeDb>>>;
  let uid = '';
  const PASS = 'a-long-test-password-1';
  const c = () => h.client;
  beforeAll(async () => {
    h = (await makeDb())!;
    const role = (await c().role.create({ data: { name: 'دور تجريبي' } as never })).id;
    uid = await createUserRecord(c(), 'system', { name: 'شخص', email: 'totp@example.test', password: PASS, roleId: role });
  }, 60_000);
  afterAll(async () => h?.drop());

  it('a wrong first code keeps nothing; the right one turns it on, ends the sessions, and the sign-in then asks for a code', async () => {
    expect(await totpIsOn(c(), uid)).toBe(false);
    const { secret, uri } = await beginTotp(c(), uid);
    expect(uri).toContain(`secret=${secret}`);
    await createSession(c(), uid);
    await expect(enableTotp(c(), uid, secret, '000000')).rejects.toBeInstanceOf(TotpSetupError);
    await expect(enableTotp(c(), uid, 'not a secret', '123456')).rejects.toBeInstanceOf(TotpSetupError);
    expect(await totpIsOn(c(), uid)).toBe(false);
    await enableTotp(c(), uid, secret, totpAt(secret, Date.now()));
    expect(await totpIsOn(c(), uid)).toBe(true);
    expect(await c().session.count({ where: { userId: uid } })).toBe(0);
    expect((await c().user.findUniqueOrThrow({ where: { id: uid } })).totpSealed).not.toContain(secret); // sealed, never plain
    const noCode = await attemptLogin(c(), { email: 'totp@example.test', password: PASS });
    expect(noCode).toMatchObject({ ok: false, reason: 'totp' });
    await expect(beginTotp(c(), uid)).rejects.toThrow('شغّالة من قبل');
    expect(JSON.stringify(await c().auditLog.findMany({ where: { entityId: uid } }))).not.toContain(secret);
  });

  it('turning it off needs the password AND a current code', async () => {
    const sealed = (await c().user.findUniqueOrThrow({ where: { id: uid } })).totpSealed!;
    const { unseal } = await import('@/core/crypto/seal');
    const secret = unseal(sealed);
    await expect(disableTotp(c(), uid, 'wrong-password-123', totpAt(secret, Date.now()))).rejects.toBeInstanceOf(TotpSetupError);
    await expect(disableTotp(c(), uid, PASS, '000000')).rejects.toBeInstanceOf(TotpSetupError);
    expect(await totpIsOn(c(), uid)).toBe(true);
    await disableTotp(c(), uid, PASS, totpAt(secret, Date.now()));
    expect(await totpIsOn(c(), uid)).toBe(false);
  });
});
