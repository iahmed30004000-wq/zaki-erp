import type { Prisma, PrismaClient } from '@prisma/client';
import { audit } from '../audit/log';
import { BUILT_LINKS } from './contract';
import { getSetting, putSecret, readSecret, secretStatus } from '../settings/settings';

type Client = PrismaClient | Prisma.TransactionClient;

export type LinkCode = string;
export const urlKey = (code: LinkCode) => `link.${code}.url`;
export const apiKey = (code: LinkCode) => `link.${code}.key`;
export const signingKey = (code: LinkCode) => `link.${code}.signing`;

/** Words of the card, as a state the screen can colour. */
export type LinkHealth = 'OFF' | 'OK' | 'DOWN' | 'RED';

export function healthOf(
  row: { enabled: boolean; failingSince: Date | null },
  hasAddressAndKey: boolean,
  now: Date,
  redAfterMinutes: number
): LinkHealth {
  if (!row.enabled || !hasAddressAndKey) return 'OFF';
  if (!row.failingSince) return 'OK';
  return now.getTime() - row.failingSince.getTime() >= redAfterMinutes * 60_000 ? 'RED' : 'DOWN';
}

const clip = (s: string) => (s.length > 300 ? s.slice(0, 300) + '…' : s);

export async function markSuccess(client: Client, code: LinkCode, opts: { standIn: boolean; now?: Date }): Promise<void> {
  await client.systemLink.update({
    where: { code },
    data: { lastSuccessAt: opts.now ?? new Date(), failingSince: null, lastError: null, standIn: opts.standIn },
  });
}

/** The first failure of a run starts the clock; the next ones only refresh the reason. The reason never holds a key (callers pass a sanitized one). */
export async function markFailure(client: Client, code: LinkCode, reason: string, now: Date = new Date()): Promise<void> {
  const row = await client.systemLink.findUnique({ where: { code }, select: { failingSince: true } });
  await client.systemLink.update({
    where: { code },
    data: { failingSince: row?.failingSince ?? now, lastError: clip(reason) },
  });
}

export interface LinkCard {
  code: string;
  name: string;
  ready: boolean;
  enabled: boolean;
  standIn: boolean;
  health: LinkHealth;
  failingSince: Date | null;
  lastSuccessAt: Date | null;
  lastError: string | null;
  url: { isSet: boolean; hint: string | null };
  key: { isSet: boolean; hint: string | null };
  signing: { isSet: boolean; hint: string | null };
  waitingIn: number;
  waitingOut: number;
  stuck: number;
}

/** What the screen shows. The sealed values are never read here: only whether they are set and their last four characters. */
export async function linkCards(client: Client, now: Date = new Date()): Promise<LinkCard[]> {
  const [rows, redAfter] = await Promise.all([
    client.systemLink.findMany({ orderBy: { sortOrder: 'asc' } }),
    getSetting(client, 'links.redAfterMinutes'),
  ]);
  const cards: LinkCard[] = [];
  for (const r of rows) {
    const [url, key, signing, waitingIn, waitingOut, stuck] = await Promise.all([
      secretStatus(client, urlKey(r.code)),
      secretStatus(client, apiKey(r.code)),
      secretStatus(client, signingKey(r.code)),
      client.inbox.count({ where: { source: r.code, status: 'PENDING' } }),
      client.outbox.count({ where: { target: r.code, status: 'PENDING' } }),
      client.inbox.count({ where: { source: r.code, status: 'PENDING', attempts: { gt: 0 } } }),
    ]);
    cards.push({
      code: r.code,
      name: r.name,
      ready: r.ready || BUILT_LINKS.includes(r.code),
      enabled: r.enabled,
      standIn: r.standIn,
      health: healthOf(r, url.isSet && key.isSet, now, redAfter),
      failingSince: r.failingSince,
      lastSuccessAt: r.lastSuccessAt,
      lastError: r.lastError,
      url,
      key,
      signing,
      waitingIn,
      waitingOut,
      stuck,
    });
  }
  return cards;
}

/** Saves what the owner typed. A blank field leaves the stored value alone (write-only: the screen never shows it back). */
export async function saveLink(
  client: Client,
  code: LinkCode,
  input: { url?: string; key?: string; signing?: string; enabled?: boolean; name?: string },
  userId: string | null
): Promise<void> {
  const link = await client.systemLink.findUnique({ where: { code } });
  if (!link) throw new Error('unknown link');
  if (input.url?.trim()) await putSecret(client, urlKey(code), input.url.trim(), userId);
  if (input.key?.trim()) await putSecret(client, apiKey(code), input.key.trim(), userId);
  if (input.signing?.trim()) await putSecret(client, signingKey(code), input.signing.trim(), userId);
  const data: { enabled?: boolean; name?: string } = {};
  if (input.enabled !== undefined) data.enabled = input.enabled;
  if (input.name?.trim()) data.name = input.name.trim();
  if (Object.keys(data).length) {
    await client.systemLink.update({ where: { code }, data });
    await audit(client, { userId, action: 'link.update', entity: 'SystemLink', entityId: code, before: { enabled: link.enabled, name: link.name }, after: data });
  }
}

export async function readLinkSecret(client: Client, key: string): Promise<string | null> {
  return readSecret(client, key);
}
