import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createOwner, isSetUp, tokenMatches } from '@/core/auth/setup';
import { ALL_PERMISSION_KEYS, SYSTEM_ROLE_SEEDS } from '@/core/permissions/catalog';
import { cleanKeys, copyRole, ensureSystemRoles, resetRoleToDefault } from '@/core/permissions/roles';
import { effectiveLayout, resetUserLayout, roleLayout, saveRoleLayout, saveUserLayout } from '@/core/layout/store';
import { saveOwnTheme, saveRoleTheme, themeFor } from '@/core/layout/theme';
import { hasDb, makeDb } from '../helpers/tempdb';

describe.runIf(hasDb)('first run, roles and layout (real Postgres)', () => {
  let h: NonNullable<Awaited<ReturnType<typeof makeDb>>>;
  beforeAll(async () => { h = (await makeDb())!; }, 60_000);
  afterAll(async () => h?.drop());

  it('the bootstrap token is compared safely and an empty one never matches', () => {
    expect(tokenMatches('abc', 'abc')).toBe(true);
    expect(tokenMatches('abd', 'abc')).toBe(false);
    expect(tokenMatches('', '')).toBe(false);
    expect(tokenMatches('abc', '')).toBe(false);
  });

  it('setup creates the six roles and the owner, once; a second try is closed', async () => {
    expect(await isSetUp(h.client)).toBe(false);
    const r = await createOwner(h.client, { name: 'المالك', email: 'Boss@Example.test', password: 'test-owner-password-1' });
    expect(r.ok).toBe(true);
    expect(await isSetUp(h.client)).toBe(true);
    expect(await h.client.role.count()).toBe(SYSTEM_ROLE_SEEDS.length);
    const owner = await h.client.role.findUniqueOrThrow({ where: { systemCode: 'owner' }, include: { permissions: true } });
    expect(owner.permissions.map((p) => p.permission).sort()).toEqual([...ALL_PERMISSION_KEYS].sort());
    expect((await h.client.user.findFirstOrThrow()).email).toBe('boss@example.test');
    expect(await createOwner(h.client, { name: 'ثاني', email: 'second@example.test', password: 'test-owner-password-2' })).toEqual({ ok: false, error: 'closed' });
    expect(await h.client.user.count()).toBe(1);
    expect((await h.client.auditLog.findFirstOrThrow({ where: { action: 'setup.owner' } })).userId).not.toBeNull();
  });

  it('a short password or a bad email is refused before anything is written', async () => {
    const db2 = (await makeDb())!;
    try {
      expect(await createOwner(db2.client, { name: 'a', email: 'a@example.test', password: 'short' })).toEqual({ ok: false, error: 'weak' });
      expect(await createOwner(db2.client, { name: 'a', email: 'not-an-email', password: 'test-long-enough-password' })).toEqual({ ok: false, error: 'email' });
      expect(await db2.client.user.count()).toBe(0);
    } finally { await db2.drop(); }
  });

  it('seeding roles twice changes nothing and never overwrites what the owner edited', async () => {
    const keeper = await h.client.role.findUniqueOrThrow({ where: { systemCode: 'keeper' } });
    await h.client.role.update({ where: { id: keeper.id }, data: { name: 'أمين المخزن' } });
    await h.client.rolePermission.deleteMany({ where: { roleId: keeper.id, permission: 'counts.count' } });
    await ensureSystemRoles(h.client);
    expect(await h.client.role.count()).toBe(SYSTEM_ROLE_SEEDS.length);
    expect((await h.client.role.findUniqueOrThrow({ where: { id: keeper.id } })).name).toBe('أمين المخزن');
  });

  it('«إرجاع للافتراضي» restores exactly the seeded keys, even after a rename; the owner and made-up roles have no default', async () => {
    const keeper = await h.client.role.findUniqueOrThrow({ where: { systemCode: 'keeper' } });
    expect(await resetRoleToDefault(h.client, keeper.id)).toBe(true);
    const keys = (await h.client.rolePermission.findMany({ where: { roleId: keeper.id } })).map((p) => p.permission).sort();
    expect(keys).toEqual([...SYSTEM_ROLE_SEEDS.find((s) => s.code === 'keeper')!.keys].sort());
    const mine = await h.client.role.create({ data: { name: 'دوري' } });
    expect(await resetRoleToDefault(h.client, mine.id)).toBe(false);
  });

  it('«نسخ» makes an ordinary role with the same keys; only catalogue keys are ever stored', async () => {
    const keeper = await h.client.role.findUniqueOrThrow({ where: { systemCode: 'keeper' }, include: { permissions: true } });
    const id = await copyRole(h.client, keeper.id, 'نسخة أمين');
    const copy = await h.client.role.findUniqueOrThrow({ where: { id: id! }, include: { permissions: true } });
    expect(copy.isSystem).toBe(false);
    expect(copy.systemCode).toBeNull();
    expect(copy.permissions.map((p) => p.permission).sort()).toEqual(keeper.permissions.map((p) => p.permission).sort());
    expect(cleanKeys(['dashboard.view', 'dashboard.view', 'made.up'])).toEqual(['dashboard.view']);
  });

  it('a person’s layout sits on the owner’s base per list, and «ارجع لترتيب المالك» returns to the base', async () => {
    const role = await h.client.role.findUniqueOrThrow({ where: { systemCode: 'keeper' } });
    const user = await h.client.user.create({ data: { email: 'k@example.test', name: 'ك', passwordHash: 'x', roleId: role.id } });
    const u = { id: user.id, roleId: role.id };
    await saveRoleLayout(h.client, user.id, role.id, 'SIDEBAR', { order: ['a', 'b'], hidden: ['themes'], pinned: [] });
    expect(await effectiveLayout(h.client, u, 'SIDEBAR')).toMatchObject({ order: ['a', 'b'], hidden: ['themes'] });
    await saveUserLayout(h.client, user.id, 'SIDEBAR', { order: ['b', 'a'], hidden: [], pinned: [] });
    expect(await effectiveLayout(h.client, u, 'SIDEBAR')).toMatchObject({ order: ['b', 'a'], hidden: ['themes'] });
    await resetUserLayout(h.client, user.id, 'SIDEBAR');
    expect(await effectiveLayout(h.client, u, 'SIDEBAR')).toMatchObject({ order: ['a', 'b'], hidden: ['themes'] });
    expect((await roleLayout(h.client, role.id, 'SIDEBAR'))?.order).toEqual(['a', 'b']);
  });

  it('garbage stored as a layout reads as an empty one, never as an error', async () => {
    const role = await h.client.role.findFirstOrThrow();
    const user = await h.client.user.create({ data: { email: 'g@example.test', name: 'غ', passwordHash: 'x', roleId: role.id } });
    await h.client.userLayout.create({ data: { userId: user.id, surface: 'SIDEBAR', layout: 'not an object' } });
    expect(await effectiveLayout(h.client, { id: user.id, roleId: role.id }, 'SIDEBAR')).toEqual({ order: [], hidden: [], pinned: [] });
  });

  it('a person opens with their own theme, else their role’s, else the default; a stored typo falls back', async () => {
    const role = await h.client.role.findUniqueOrThrow({ where: { systemCode: 'viewer' } });
    const user = await h.client.user.create({ data: { email: 't@example.test', name: 'ث', passwordHash: 'x', roleId: role.id } });
    const who = { id: user.id, defaultTheme: null as string | null };
    expect(await themeFor(h.client, who)).toBe('clean');
    await saveRoleTheme(h.client, role.id, 'clean');
    expect(await themeFor(h.client, { ...who, defaultTheme: 'clean' })).toBe('clean');
    await saveOwnTheme(h.client, user.id, 'sea');
    expect(await themeFor(h.client, { ...who, defaultTheme: 'clean' })).toBe('sea');
    // day only (1/1/2027): a dark one saved before is kept in the row and opens on the default
    await h.client.userLayout.update({ where: { userId_surface: { userId: user.id, surface: 'THEME' } }, data: { layout: { theme: 'layl' } } });
    expect(await themeFor(h.client, who)).toBe('clean');
    await saveOwnTheme(h.client, user.id, 'midnight');
    expect(await themeFor(h.client, who)).toBe('clean');
  });
});
