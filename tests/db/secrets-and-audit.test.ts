import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { audit } from '@/core/audit/log';
import { getSetting, listSecretStatuses, putSecret, readSecret, secretStatus, setSetting } from '@/core/settings/settings';
import { hasDb, makeDb } from '../helpers/tempdb';

vi.stubEnv('ENCRYPTION_KEY', 'ab'.repeat(32));

describe.runIf(hasDb)('secrets and the audit log (real Postgres)', () => {
  let h: NonNullable<Awaited<ReturnType<typeof makeDb>>>;
  const PLAIN = 'sk_example_ZZZZ_abcdef123456';
  beforeAll(async () => { h = (await makeDb())!; }, 60_000);
  afterAll(async () => h?.drop());

  it('a secret is stored sealed, shown only by its last four, and the audit row never holds it', async () => {
    await putSecret(h.client, 'oms.token', PLAIN, null);
    const row = await h.client.secret.findUniqueOrThrow({ where: { key: 'oms.token' } });
    expect(row.sealed).not.toContain(PLAIN);
    expect(row.hint).toBe('3456');
    expect(await secretStatus(h.client, 'oms.token')).toEqual({ key: 'oms.token', isSet: true, hint: '3456' });
    expect(await secretStatus(h.client, 'missing')).toEqual({ key: 'missing', isSet: false, hint: null });
    const everything = JSON.stringify(await h.client.auditLog.findMany());
    expect(everything).not.toContain(PLAIN);
    expect(everything).not.toContain(row.sealed);
    expect(JSON.stringify(await listSecretStatuses(h.client))).not.toMatch(/sealed|ZZZZ/);
    expect(await readSecret(h.client, 'oms.token')).toBe(PLAIN); // the server can use it
  });

  it('writing a secret again replaces it', async () => {
    await putSecret(h.client, 'oms.token', 'another-value-7890', null);
    expect(await readSecret(h.client, 'oms.token')).toBe('another-value-7890');
    expect((await secretStatus(h.client, 'oms.token')).hint).toBe('7890');
  });

  it('an audit row with a credential-shaped property stores it redacted', async () => {
    await audit(h.client, { action: 'test', entity: 'X', entityId: '1', after: { password: 'hunter2-hunter2', fine: 'ok' } });
    const row = await h.client.auditLog.findFirstOrThrow({ where: { action: 'test' } });
    expect(JSON.stringify(row.after)).not.toContain('hunter2');
    expect(JSON.stringify(row.after)).toContain('ok');
  });

  it('the audit log is append-only: the database itself refuses an update and a delete', async () => {
    await expect(h.client.auditLog.updateMany({ data: { action: 'changed' } })).rejects.toThrow(/append-only/);
    await expect(h.client.auditLog.deleteMany({})).rejects.toThrow(/append-only/);
  });

  it('settings fall back to their defaults and take the owner’s value, and a value of the wrong kind is ignored', async () => {
    expect(await getSetting(h.client, 'auth.sessionDays')).toBe(14);
    await setSetting(h.client, 'auth.sessionDays', 30, null);
    expect(await getSetting(h.client, 'auth.sessionDays')).toBe(30);
    await h.client.setting.update({ where: { key: 'auth.sessionDays' }, data: { value: 'soon' } });
    expect(await getSetting(h.client, 'auth.sessionDays')).toBe(14);
  });
});
