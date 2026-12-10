import type { Prisma, PrismaClient } from '@prisma/client';
import { openingTheme, sanitizeTheme } from '@/styles/themes';

type Client = PrismaClient | Prisma.TransactionClient;

/** The theme a person opens with: their own, else the role's default, else the system default. */
export async function themeFor(client: Client, user: { id: string; defaultTheme: string | null }): Promise<string> {
  const own = await client.userLayout.findUnique({ where: { userId_surface: { userId: user.id, surface: 'THEME' } } });
  const key = (own?.layout as { theme?: string } | null)?.theme ?? null;
  return openingTheme(key, user.defaultTheme);
}

export async function saveOwnTheme(client: Client, userId: string, theme: string): Promise<void> {
  const layout = { theme: sanitizeTheme(theme) };
  await client.userLayout.upsert({ where: { userId_surface: { userId, surface: 'THEME' } }, create: { userId, surface: 'THEME', layout }, update: { layout } });
}

export async function saveRoleTheme(client: Client, roleId: string, theme: string | null): Promise<void> {
  await client.role.update({ where: { id: roleId }, data: { defaultTheme: theme ? sanitizeTheme(theme) : null } });
}
