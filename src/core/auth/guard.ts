import { cache } from 'react';
import { cookies } from 'next/headers';
import { forbidden, redirect } from 'next/navigation';
import { db } from '../db';
import { isProduction } from '../env';
import { SESSION_COOKIE, createSession, destroySession, findSession } from './session';

export interface CurrentUser {
  id: string;
  email: string;
  name: string;
  roleId: string;
  roleName: string;
  defaultTheme: string | null;
  permissions: ReadonlySet<string>;
  scopes: { countryId: string | null; warehouseId: string | null }[];
}

/** Who is asking? One lookup per request. Null = nobody (no cookie, expired, or the user was stopped). */
export const currentUser = cache(async (): Promise<CurrentUser | null> => {
  const store = await cookies();
  const token = store.get(SESSION_COOKIE)?.value;
  if (!token) return null;
  const session = await findSession(db, token);
  if (!session) return null;
  const user = await db.user.findUnique({
    where: { id: session.userId },
    include: { role: { include: { permissions: true } }, scopes: true },
  });
  if (!user || user.status !== 'ACTIVE') return null;
  return {
    id: user.id,
    email: user.email,
    name: user.name,
    roleId: user.roleId,
    roleName: user.role.name,
    defaultTheme: user.role.defaultTheme,
    permissions: new Set(user.role.permissions.map((p) => p.permission)),
    scopes: user.scopes.map((s) => ({ countryId: s.countryId, warehouseId: s.warehouseId })),
  };
});

/** For pages: nobody → the login screen. */
export async function requireUser(): Promise<CurrentUser> {
  const user = await currentUser();
  if (!user) redirect('/login');
  return user;
}

/** For pages: signed in but without the key → a real 403 page. */
export async function requirePermission(key: string): Promise<CurrentUser> {
  const user = await requireUser();
  if (!user.permissions.has(key)) forbidden();
  return user;
}

/** For pages shared by two jobs (sending and receiving): the person needs one of the keys. */
export async function requireAnyPermission(keys: string[]): Promise<CurrentUser> {
  const user = await requireUser();
  if (!keys.some((k) => user.permissions.has(k))) forbidden();
  return user;
}

export async function startSession(userId: string): Promise<void> {
  const { token, expiresAt } = await createSession(db, userId);
  const store = await cookies();
  store.set(SESSION_COOKIE, token, { httpOnly: true, sameSite: 'lax', secure: isProduction(), path: '/', expires: expiresAt });
}

export async function endSession(): Promise<void> {
  const store = await cookies();
  const token = store.get(SESSION_COOKIE)?.value;
  if (token) await destroySession(db, token);
  store.delete(SESSION_COOKIE);
}

/* ── route handlers ── */

type Handler<C> = (req: Request, ctx: C & { user: CurrentUser }) => Promise<Response> | Response;

/**
 * Every API route asks «who are you and what may you do» first — by wrapping its handler in `withAuth`.
 * `every-route-asks-who.test.ts` lists every route file and fails on one that neither does this nor is on the public list.
 */
export function withAuth<C = unknown>(permission: string | null, handler: Handler<C>) {
  return async (req: Request, ctx: C): Promise<Response> => {
    const user = await currentUser();
    if (!user) return Response.json({ error: 'سجّل دخولك أول' }, { status: 401 });
    if (permission && !user.permissions.has(permission)) return Response.json({ error: 'ما عندك صلاحية لهالشي' }, { status: 403 });
    return handler(req, { ...(ctx as C), user });
  };
}
