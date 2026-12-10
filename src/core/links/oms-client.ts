/**
 * The ERP's side of `oms-erp.v1`: one small client over fetch. The address and the key are typed in «الربط» and read sealed;
 * nothing here ever puts either of them in an error, a log or a response.
 */
import type { Prisma, PrismaClient } from '@prisma/client';
import { getSetting, readSecret } from '../settings/settings';
import { apiKey, urlKey } from './state';

type Client = PrismaClient | Prisma.TransactionClient;

export type LinkErrorCode = 'NOT_LINKED' | 'INSECURE_URL' | 'DOOR_MISSING' | 'HTTP' | 'NETWORK' | 'BAD_ANSWER';

export class LinkError extends Error {
  constructor(
    public code: LinkErrorCode,
    message: string,
    public status?: number,
    /** The answer's JSON body when there was one (the 409 of stock/apply carries its rows). */
    public body?: unknown
  ) {
    super(message);
  }
}

export interface Conn {
  code: string;
  baseUrl: string;
  key: string;
  insecureHosts: string[];
  timeoutMs: number;
}

const LOOPBACK = new Set(['localhost', '127.0.0.1', '::1', '[::1]']);

export async function connOf(client: Client, code: string): Promise<Conn | null> {
  const [url, key, hosts, timeout] = await Promise.all([
    readSecret(client, urlKey(code)),
    readSecret(client, apiKey(code)),
    getSetting(client, 'links.insecureHosts'),
    getSetting(client, 'links.timeoutSeconds'),
  ]);
  if (!url || !key) return null;
  return {
    code,
    baseUrl: url.trim().replace(/\/+$/, ''),
    key: key.trim(),
    insecureHosts: hosts.split(',').map((h) => h.trim().toLowerCase()).filter(Boolean),
    timeoutMs: Math.max(1, timeout) * 1000,
  };
}

/** https only; plain http is for the machine itself or a host the owner listed. */
export function checkUrl(conn: Pick<Conn, 'baseUrl' | 'insecureHosts'>): URL {
  let u: URL;
  try {
    u = new URL(conn.baseUrl);
  } catch {
    throw new LinkError('INSECURE_URL', 'الرابط مش مكتوب صح');
  }
  if (u.protocol === 'https:') return u;
  if (u.protocol === 'http:' && (LOOPBACK.has(u.hostname) || conn.insecureHosts.includes(u.hostname.toLowerCase()))) return u;
  throw new LinkError('INSECURE_URL', 'الرابط لازم يبدأ بـ https');
}

/** An error text that cannot carry the key, whatever the other system echoed back. */
export function scrub(text: string, conn: Pick<Conn, 'key'>): string {
  let t = text;
  if (conn.key) t = t.split(conn.key).join('••••');
  return t.length > 300 ? t.slice(0, 300) + '…' : t;
}

export interface Answer<T = unknown> {
  status: number;
  json: T;
  /** The stand-in marks every answer with a header; a real order system never does. */
  standIn: boolean;
}

export type Fetcher = typeof fetch;

async function call(conn: Conn, method: string, path: string, body: unknown, idempotencyKey: string | null, fetcher: Fetcher, acceptStatuses: number[]): Promise<Answer> {
  const base = checkUrl(conn);
  const url = new URL(path, base.toString().endsWith('/') ? base.toString() : base.toString() + '/');
  const headers: Record<string, string> = { Authorization: `Bearer ${conn.key}`, Accept: 'application/json' };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (idempotencyKey) headers['Idempotency-Key'] = idempotencyKey;
  let res: Response;
  try {
    res = await fetcher(url.toString(), {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(conn.timeoutMs),
      redirect: 'error',
    });
  } catch (e) {
    throw new LinkError('NETWORK', scrub(e instanceof Error ? e.message : 'فشل الاتصال', conn));
  }
  const text = await res.text().catch(() => '');
  let json: unknown = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = null;
  }
  const standIn = res.headers.get('x-stand-in') === 'fake-oms';
  if (acceptStatuses.includes(res.status)) return { status: res.status, json, standIn };
  if (res.status === 404 && (json as { code?: string } | null)?.code === 'door.not_found') {
    throw new LinkError('DOOR_MISSING', 'الباب مش مفتوح عند الطرف الثاني', 404, json);
  }
  throw new LinkError('HTTP', scrub(`رد الطرف الثاني برقم ${res.status}`, conn), res.status, json);
}

export const omsGet = (conn: Conn, path: string, params: Record<string, string | number | undefined>, fetcher: Fetcher = fetch) => {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== '') q.set(k, String(v));
  const qs = q.toString();
  return call(conn, 'GET', path.replace(/^\//, '') + (qs ? `?${qs}` : ''), undefined, null, fetcher, [200]);
};

export const omsSend = (conn: Conn, method: 'POST' | 'PUT', path: string, body: unknown, idempotencyKey: string, fetcher: Fetcher = fetch, acceptStatuses: number[] = [200]) =>
  call(conn, method, path.replace(/^\//, ''), body, idempotencyKey, fetcher, acceptStatuses);

/** The envelope every read door of the contract answers in. */
export function readEnvelope(json: unknown): Record<string, unknown> {
  const e = json as { system?: unknown; version?: unknown; data?: unknown } | null;
  if (!e || e.system !== 'oms' || e.version !== '1' || !e.data || typeof e.data !== 'object') {
    throw new LinkError('BAD_ANSWER', 'الجواب مش على شكل العقد');
  }
  return e.data as Record<string, unknown>;
}
