/**
 * The ERP's own read doors (`erp-*.v1`, 02 §10.3–10.4): a system calls with `Authorization: Bearer <key>`.
 * Two kinds of key are honoured. A KEY OF A SYSTEM is made on «رموز الأنظمة» (S18): shown once, kept only as a hash, with scopes, and it may carry the cost mark when its maker
 * holds `costs.view`. The older SEALED key (`door.<scope>`, typed in the settings) still works for the store doors and never carries the cost mark.
 * Without a key, with a wrong or a revoked one, or one without the scope, the answer is the same plain 401 that says nothing about which.
 */
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import type { PrismaClient } from '@prisma/client';
import { audit } from '../audit/log';
import { readSecret } from '../settings/settings';

export const doorKeyName = (scope: string) => `door.${scope}`;

/** The scopes a system's key may hold. `money` ones read capital and profit, so only a maker with the cost key may give them. */
export const DOOR_SCOPES: { scope: string; label: string; money: boolean }[] = [
  { scope: 'oms.read', label: 'يقرا حركة المتاجر وصافيها', money: true },
  { scope: 'command.read', label: 'يقرا لقطة الأرقام (رأس المال والربح)', money: true },
  { scope: 'mediabuyer.read', label: 'يقرا اقتصاد كل منتج للإعلانات', money: true },
  { scope: 'workspace.read', label: 'يقرا المخزون وأوامر التجميع', money: false },
  { scope: 'mcp.use', label: 'موصِّل المساعد: يقرا الأرقام ويقترح فقط', money: true },
];
/** The mark inside `scopes` that lets a key see prices and costs. */
export const COST_MARK = 'costs';

const digest = (s: string) => createHash('sha256').update(s).digest();
export const hashKey = (key: string) => createHash('sha256').update(key).digest('hex');
const bearer = (req: Request) => {
  const h = req.headers.get('authorization') ?? '';
  return h.startsWith('Bearer ') ? h.slice(7).trim() : '';
};

export interface DoorAccess { ok: boolean; costs: boolean }

/** One minute is enough for «آخر استعمال»; a busy reader does not write a row per call. */
const TOUCH_EVERY_MS = 60_000;

export async function doorAccess(client: PrismaClient, req: Request, scope: string, now: Date = new Date()): Promise<DoorAccess> {
  const given = bearer(req);
  if (!given) return { ok: false, costs: false };
  const token = await client.systemToken.findUnique({ where: { tokenHash: hashKey(given) } });
  if (token) {
    if (token.revokedAt || !token.scopes.includes(scope)) return { ok: false, costs: false };
    if (!token.lastUsedAt || now.getTime() - token.lastUsedAt.getTime() >= TOUCH_EVERY_MS) await client.systemToken.update({ where: { id: token.id }, data: { lastUsedAt: now } });
    return { ok: true, costs: token.scopes.includes(COST_MARK) };
  }
  const stored = await readSecret(client, doorKeyName(scope));
  if (!stored) return { ok: false, costs: false };
  return { ok: timingSafeEqual(digest(given), digest(stored)), costs: false };
}

export async function doorAllows(client: PrismaClient, req: Request, scope: string): Promise<boolean> {
  return (await doorAccess(client, req, scope)).ok;
}

/** Wraps a door handler the way `withAuth` wraps a screen's: the key first, the work after. The handler learns whether the key may see costs. */
export function withDoor(client: PrismaClient, scope: string, handler: (req: Request, access: { costs: boolean }) => Promise<Response>) {
  return async (req: Request): Promise<Response> => {
    const access = await doorAccess(client, req, scope);
    if (!access.ok) return Response.json({ code: 'auth.bad_key' }, { status: 401 });
    return handler(req, { costs: access.costs });
  };
}

export interface TokenView { id: string; name: string; system: string; prefix: string; scopes: string[]; withCosts: boolean; revoked: boolean; lastUsedAt: Date | null; createdAt: Date }

export async function listTokens(client: PrismaClient): Promise<TokenView[]> {
  const rows = await client.systemToken.findMany({ orderBy: { createdAt: 'desc' } });
  return rows.map((t) => ({ id: t.id, name: t.name, system: t.system, prefix: t.prefix, scopes: t.scopes.filter((s) => s !== COST_MARK), withCosts: t.scopes.includes(COST_MARK), revoked: t.revokedAt !== null, lastUsedAt: t.lastUsedAt, createdAt: t.createdAt }));
}

export class TokenError extends Error {
  constructor(public code: 'name.required' | 'name.taken' | 'scope.required' | 'scope.unknown' | 'costs.forbidden' | 'token.unknown', message: string) { super(message); }
}

/** Makes a key. The plain text is returned once and never stored. A money scope or the cost mark needs a maker who holds `costs.view`. */
export async function createToken(
  client: PrismaClient,
  input: { name: string; system: string; scopes: string[]; withCosts: boolean; makerHasCosts: boolean },
  userId: string
): Promise<{ id: string; key: string }> {
  const name = input.name.trim();
  if (!name) throw new TokenError('name.required', 'اكتب اسم للرمز');
  if (!input.scopes.length) throw new TokenError('scope.required', 'اختار شو بيقدر يقرا');
  const known = new Map(DOOR_SCOPES.map((s) => [s.scope, s]));
  for (const s of input.scopes) if (!known.has(s)) throw new TokenError('scope.unknown', 'في صلاحية مش معروفة');
  const needsCosts = input.withCosts || input.scopes.some((s) => known.get(s)?.money);
  if (needsCosts && !input.makerHasCosts) throw new TokenError('costs.forbidden', 'هالصلاحيات بتفتح أرقام الفلوس، وما بيعملها إلا اللي معه صلاحية الأسعار والكلف');
  if (await client.systemToken.findUnique({ where: { name } })) throw new TokenError('name.taken', 'في رمز بنفس الاسم');
  const key = `zk_${randomBytes(32).toString('base64url')}`;
  const scopes = [...new Set(input.scopes)];
  if (input.withCosts || scopes.some((s) => known.get(s)?.money)) scopes.push(COST_MARK);
  const row = await client.systemToken.create({ data: { name, system: input.system.trim() || 'OTHER', tokenHash: hashKey(key), prefix: key.slice(0, 7), scopes } });
  await audit(client, { userId, action: 'token.create', entity: 'SystemToken', entityId: row.id, after: { name, system: row.system, scopes } });
  return { id: row.id, key };
}

export async function revokeToken(client: PrismaClient, id: string, userId: string): Promise<void> {
  const t = await client.systemToken.findUnique({ where: { id } });
  if (!t) throw new TokenError('token.unknown', 'الرمز مش موجود');
  if (t.revokedAt) return;
  await client.systemToken.update({ where: { id }, data: { revokedAt: new Date() } });
  await audit(client, { userId, action: 'token.revoke', entity: 'SystemToken', entityId: id, before: { name: t.name } });
}
