import type { Prisma, PrismaClient } from '@prisma/client';
import { audit } from '../audit/log';
import { Layout, parseLayout, resolveLayout } from './arrangement';

type Client = PrismaClient | Prisma.TransactionClient;

export async function roleLayout(client: Client, roleId: string, surface: string): Promise<Layout | null> {
  const row = await client.layoutPreset.findUnique({ where: { roleId_surface: { roleId, surface } } });
  return row ? parseLayout(row.layout) : null;
}

export async function userLayout(client: Client, userId: string, surface: string): Promise<Layout | null> {
  const row = await client.userLayout.findUnique({ where: { userId_surface: { userId, surface } } });
  return row ? parseLayout(row.layout) : null;
}

export async function effectiveLayout(client: Client, user: { id: string; roleId: string }, surface: string): Promise<Layout> {
  const [base, own] = await Promise.all([roleLayout(client, user.roleId, surface), userLayout(client, user.id, surface)]);
  return resolveLayout(base, own);
}

/** The owner's base for a role. */
export async function saveRoleLayout(client: Client, byUserId: string, roleId: string, surface: string, layout: Layout): Promise<void> {
  const clean = parseLayout(layout);
  await client.layoutPreset.upsert({
    where: { roleId_surface: { roleId, surface } },
    create: { roleId, surface, layout: clean as unknown as Prisma.InputJsonValue },
    update: { layout: clean as unknown as Prisma.InputJsonValue },
  });
  await audit(client, { userId: byUserId, action: 'layout.role.save', entity: 'LayoutPreset', entityId: `${roleId}:${surface}`, after: clean });
}

/** A person's own arrangement — only ever written for the signed-in person. */
export async function saveUserLayout(client: Client, userId: string, surface: string, layout: Layout): Promise<void> {
  const clean = parseLayout(layout);
  await client.userLayout.upsert({
    where: { userId_surface: { userId, surface } },
    create: { userId, surface, layout: clean as unknown as Prisma.InputJsonValue },
    update: { layout: clean as unknown as Prisma.InputJsonValue },
  });
}

/** «ارجع لترتيب المالك». */
export async function resetUserLayout(client: Client, userId: string, surface: string): Promise<void> {
  await client.userLayout.deleteMany({ where: { userId, surface } });
}

/** The view (عجلة · شبكة · قائمة) this person last chose for a screen; the list view until they choose. */
export async function viewOf(client: Client, userId: string, screen: string): Promise<'wheel' | 'grid' | 'list'> {
  const row = await client.userLayout.findUnique({ where: { userId_surface: { userId, surface: `VIEW:${screen}` } } });
  const v = (row?.layout as { view?: unknown } | null)?.view;
  return v === 'wheel' || v === 'grid' || v === 'list' ? v : 'list';
}
