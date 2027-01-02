import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { attemptLogin } from '@/core/auth/login';
import { hashPassword } from '@/core/auth/password';
import { createSession, destroySession, findSession, hashToken } from '@/core/auth/session';
import { newTotpSecret, totpAt } from '@/core/auth/totp';
import { seal } from '@/core/crypto/seal';
import { setSetting } from '@/core/settings/settings';
import { hasDb, makeDb } from '../helpers/tempdb';

vi.stubEnv('ENCRYPTION_KEY', 'ab'.repeat(32));

describe.runIf(hasDb)('login, lock-out and sessions (real Postgres)', () => {
  let h: NonNullable<Awaited<ReturnType<typeof makeDb>>>;
  let userId: string;
  const email = 'someone@example.test';
  const password = 'test-password-for-login-1';

  beforeAll(async () => {
    h = (await makeDb())!;
    const role = await h.client.role.create({ data: { name: 'دور اختبار' } });
    const u = await h.client.user.create({ data: { email, name: 'شخص', passwordHash: await hashPassword(password), roleId: role.id } });
    userId = u.id;
  }, 60_000);
  afterAll(async () => h?.drop());

  it('a right password enters; the failure counter is cleared', async () => {
    await attemptLogin(h.client, { email, password: 'wrong-1' });
    const ok = await attemptLogin(h.client, { email: ' SomeOne@Example.test ', password });
    expect(ok).toEqual({ ok: true, userId });
    expect((await h.client.user.findUniqueOrThrow({ where: { id: userId } })).failedLogins).toBe(0);
  });

  it('an unknown email and a wrong password answer the same', async () => {
    const a = await attemptLogin(h.client, { email: 'nobody@example.test', password: 'x-y-z-1234' });
    const b = await attemptLogin(h.client, { email, password: 'x-y-z-1234' });
    expect(a).toEqual({ ok: false, reason: 'bad' });
    expect(b).toEqual({ ok: false, reason: 'bad' });
  });

  it('five failures lock the account with a countdown; the right password is refused while locked; it opens after the wait', async () => {
    const t0 = new Date('2026-12-10T10:00:00Z');
    let last;
    for (let i = 0; i < 5; i++) last = await attemptLogin(h.client, { email, password: `wrong-${i}` }, t0);
    expect(last).toEqual({ ok: false, reason: 'locked', seconds: 300 });
    const during = await attemptLogin(h.client, { email, password }, new Date(t0.getTime() + 100_000));
    expect(during).toEqual({ ok: false, reason: 'locked', seconds: 200 });
    const after = await attemptLogin(h.client, { email, password }, new Date(t0.getTime() + 301_000));
    expect(after).toEqual({ ok: true, userId });
  });

  it('wrong tries sent at the same moment each count, so a burst of them still locks', async () => {
    const t0 = new Date('2026-12-20T10:00:00Z');
    const all = await Promise.all(Array.from({ length: 5 }, (_, i) => attemptLogin(h.client, { email, password: `burst-${i}` }, t0)));
    expect(all.some((r) => !r.ok && r.reason === 'locked'), JSON.stringify(all)).toBe(true);
    const next = await attemptLogin(h.client, { email, password }, new Date(t0.getTime() + 1_000));
    expect(next).toMatchObject({ ok: false, reason: 'locked' });
    expect(await attemptLogin(h.client, { email, password }, new Date(t0.getTime() + 301_000))).toEqual({ ok: true, userId });
  });

  it('the number of failures and the wait are settings the owner can change', async () => {
    await setSetting(h.client, 'auth.maxFailures', 2, null);
    await setSetting(h.client, 'auth.lockSeconds', 60, null);
    const t0 = new Date('2027-01-01T10:00:00Z');
    await attemptLogin(h.client, { email, password: 'w1' }, t0);
    expect(await attemptLogin(h.client, { email, password: 'w2' }, t0)).toEqual({ ok: false, reason: 'locked', seconds: 60 });
  });

  it('a stopped user cannot enter', async () => {
    const role = await h.client.role.findFirstOrThrow();
    await h.client.user.create({ data: { email: 'stopped@example.test', name: 'موقوف', passwordHash: await hashPassword(password), roleId: role.id, status: 'STOPPED' } });
    expect(await attemptLogin(h.client, { email: 'stopped@example.test', password })).toEqual({ ok: false, reason: 'bad' });
  });

  it('a user with a second step is asked for the code, and a wrong or right code is judged', async () => {
    const secret = newTotpSecret();
    const role = await h.client.role.findFirstOrThrow();
    await h.client.user.create({ data: { email: 'two@example.test', name: 'خطوتين', passwordHash: await hashPassword(password), roleId: role.id, totpSealed: seal(secret) } });
    const now = new Date('2028-01-01T00:00:10Z');
    expect(await attemptLogin(h.client, { email: 'two@example.test', password }, now)).toEqual({ ok: false, reason: 'totp' });
    expect(await attemptLogin(h.client, { email: 'two@example.test', password, code: '000000' }, now)).toEqual({ ok: false, reason: 'badcode' });
    const code = totpAt(secret, now.getTime());
    expect((await attemptLogin(h.client, { email: 'two@example.test', password, code }, now)).ok).toBe(true);
  });

  it('a session stores only the hash of its token, expires, and can be destroyed', async () => {
    const now = new Date('2030-01-01T00:00:00Z');
    const { token, expiresAt } = await createSession(h.client, userId, now);
    const row = await h.client.session.findUniqueOrThrow({ where: { tokenHash: hashToken(token) } });
    expect(row.tokenHash).not.toBe(token);
    expect(JSON.stringify(row)).not.toContain(token);
    expect(expiresAt.getTime() - now.getTime()).toBe(14 * 86_400_000);
    expect(await findSession(h.client, token, now)).not.toBeNull();
    expect(await findSession(h.client, token, new Date(expiresAt.getTime() + 1))).toBeNull();
    await destroySession(h.client, token);
    expect(await findSession(h.client, token, now)).toBeNull();
  });
});
