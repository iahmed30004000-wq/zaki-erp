/**
 * The ERP's own read doors (`erp-oms.v1`, 02 §10.3): a system calls with `Authorization: Bearer <key>`. The key is typed once in the ERP's settings and stored sealed
 * (`door.<scope>`); nothing here ever shows it. Without a key set, or with a wrong one, the answer is a plain 401 that says nothing about which.
 */
import { createHash, timingSafeEqual } from 'node:crypto';
import type { PrismaClient } from '@prisma/client';
import { readSecret } from '../settings/settings';

export const doorKeyName = (scope: string) => `door.${scope}`;

const digest = (s: string) => createHash('sha256').update(s).digest();

export async function doorAllows(client: PrismaClient, req: Request, scope: string): Promise<boolean> {
  const header = req.headers.get('authorization') ?? '';
  const given = header.startsWith('Bearer ') ? header.slice(7).trim() : '';
  const stored = await readSecret(client, doorKeyName(scope));
  if (!stored || !given) return false;
  return timingSafeEqual(digest(given), digest(stored));
}

/** Wraps a door handler the way `withAuth` wraps a screen's: the key first, the work after. */
export function withDoor(client: PrismaClient, scope: string, handler: (req: Request) => Promise<Response>) {
  return async (req: Request): Promise<Response> => {
    if (!(await doorAllows(client, req, scope))) return Response.json({ code: 'auth.bad_key' }, { status: 401 });
    return handler(req);
  };
}
