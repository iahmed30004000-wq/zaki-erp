import type { Prisma, PrismaClient } from '@prisma/client';
import { ALL_PERMISSION_KEYS, SYSTEM_ROLE_SEEDS } from './catalog';

type Client = PrismaClient | Prisma.TransactionClient;

/** Create the six seeded roles if they are missing. Idempotent; never touches a role the owner already edited. */
export async function ensureSystemRoles(client: Client): Promise<void> {
  for (const seed of SYSTEM_ROLE_SEEDS) {
    const exists = await client.role.findUnique({ where: { systemCode: seed.code } });
    if (exists) continue;
    const taken = await client.role.findUnique({ where: { name: seed.name } });
    const role = await client.role.create({ data: { name: taken ? `${seed.name} (نظام)` : seed.name, isSystem: true, systemCode: seed.code } });
    await client.rolePermission.createMany({ data: seed.keys.map((permission) => ({ roleId: role.id, permission })) });
  }
}

/** «إرجاع للافتراضي»: the role's keys go back to exactly what the seed says. Only a system role has a default. */
export async function resetRoleToDefault(client: Client, roleId: string): Promise<boolean> {
  const role = await client.role.findUnique({ where: { id: roleId } });
  const seed = SYSTEM_ROLE_SEEDS.find((s) => s.code === role?.systemCode);
  if (!role || !seed) return false;
  await client.rolePermission.deleteMany({ where: { roleId } });
  await client.rolePermission.createMany({ data: seed.keys.map((permission) => ({ roleId, permission })) });
  return true;
}

/** Only keys the catalogue knows are ever stored. */
export function cleanKeys(keys: string[]): string[] {
  return [...new Set(keys.filter((k) => ALL_PERMISSION_KEYS.includes(k)))];
}

/** «نسخ»: a new, ordinary role with the same keys. */
export async function copyRole(client: Client, fromId: string, name: string): Promise<string | null> {
  const from = await client.role.findUnique({ where: { id: fromId }, include: { permissions: true } });
  if (!from) return null;
  const role = await client.role.create({ data: { name, isSystem: false, defaultTheme: from.defaultTheme } });
  await client.rolePermission.createMany({ data: from.permissions.map((p) => ({ roleId: role.id, permission: p.permission })) });
  return role.id;
}
