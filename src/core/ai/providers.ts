/** The providers the owner linked (S19): their order, their sealed key and address, their budget for the month, and what is left of it. */
import type { Prisma, PrismaClient } from '@prisma/client';
import { audit } from '../audit/log';
import { dateToDay, todayOf } from '../rates/rates';
import { getSetting, putSecret, readSecret, secretStatus } from '../settings/settings';
import type { Conn } from './types';

type Client = PrismaClient | Prisma.TransactionClient;

export const KINDS = [
  { kind: 'ANTHROPIC', label: 'كلود بمفتاح' },
  { kind: 'OPENAI_COMPAT', label: 'عنوان بنفس شكل «جي بي تي» (جيميناي أو جهازك)' },
] as const;
export const keyName = (id: string) => `ai.${id}.key`;
export const urlName = (id: string) => `ai.${id}.url`;

export class ProviderInputError extends Error {}

export interface ProviderCard {
  id: string; name: string; kind: string; model: string; isLocal: boolean; enabled: boolean; sortOrder: number; monthlyBudgetK: number;
  hasKey: boolean; keyHint: string | null; hasUrl: boolean; urlHint: string | null;
  usedK: number; state: 'READY' | 'OFF' | 'NO_KEY' | 'BUDGET';
}

export const monthOf = async (client: Client, now: Date) => (await todayOf(client, now)).slice(0, 7);

async function usedTokens(client: Client, id: string, month: string): Promise<number> {
  const u = await client.aiUsage.findUnique({ where: { providerId_month: { providerId: id, month } } });
  return u ? u.inputTokens + u.outputTokens : 0;
}

export async function listProviders(client: Client, now: Date = new Date()): Promise<ProviderCard[]> {
  const rows = await client.aiProvider.findMany({ orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }] });
  const month = await monthOf(client, now);
  const out: ProviderCard[] = [];
  for (const p of rows) {
    const [key, url, used] = await Promise.all([secretStatus(client, keyName(p.id)), secretStatus(client, urlName(p.id)), usedTokens(client, p.id, month)]);
    const needsKey = !p.isLocal || p.kind === 'ANTHROPIC';
    const usedK = Math.ceil(used / 1000);
    const state = !p.enabled ? 'OFF' : needsKey && !key.isSet ? 'NO_KEY' : p.monthlyBudgetK > 0 && used >= p.monthlyBudgetK * 1000 ? 'BUDGET' : 'READY';
    out.push({ id: p.id, name: p.name, kind: p.kind, model: p.model, isLocal: p.isLocal, enabled: p.enabled, sortOrder: p.sortOrder, monthlyBudgetK: p.monthlyBudgetK, hasKey: key.isSet, keyHint: key.hint, hasUrl: url.isSet, urlHint: url.hint, usedK, state });
  }
  return out;
}

export interface ProviderInput { name: string; kind: string; model: string; isLocal: boolean; enabled: boolean; monthlyBudgetK: number; key?: string; url?: string }

function check(i: ProviderInput) {
  if (!i.name.trim()) throw new ProviderInputError('اكتب اسم للمزوّد');
  if (!KINDS.some((k) => k.kind === i.kind)) throw new ProviderInputError('اختار نوع المزوّد');
  if (!i.model.trim()) throw new ProviderInputError('اكتب اسم الموديل');
  if (!Number.isInteger(i.monthlyBudgetK) || i.monthlyBudgetK < 0) throw new ProviderInputError('الميزانية رقم صحيح (صفر = بلا حد)');
  if (i.url?.trim() && !/^https?:\/\//i.test(i.url.trim())) throw new ProviderInputError('العنوان لازم يبدأ بـ https://');
  if (i.url?.trim() && /^http:\/\//i.test(i.url.trim()) && !i.isLocal) throw new ProviderInputError('العنوان بدون تشفير مسموح بس للمزوّد «المحلّي»');
}

/** Saves a provider. A blank key or address leaves what is stored (write-only: the screen never shows them back). */
export async function saveProvider(client: PrismaClient, id: string | null, input: ProviderInput, userId: string): Promise<string> {
  check(input);
  return client.$transaction(async (tx) => {
    const name = input.name.trim();
    const clash = await tx.aiProvider.findUnique({ where: { name } });
    if (clash && clash.id !== id) throw new ProviderInputError('في مزوّد بنفس الاسم');
    const data = { name, kind: input.kind, model: input.model.trim(), isLocal: input.isLocal, enabled: input.enabled, monthlyBudgetK: input.monthlyBudgetK };
    let pid = id;
    if (pid) await tx.aiProvider.update({ where: { id: pid }, data });
    else {
      const last = await tx.aiProvider.aggregate({ _max: { sortOrder: true } });
      pid = (await tx.aiProvider.create({ data: { ...data, sortOrder: (last._max.sortOrder ?? 0) + 1 } })).id;
    }
    if (input.key?.trim()) await putSecret(tx, keyName(pid), input.key.trim(), userId);
    if (input.url?.trim()) await putSecret(tx, urlName(pid), input.url.trim(), userId);
    await audit(tx, { userId, action: id ? 'ai.provider.update' : 'ai.provider.create', entity: 'AiProvider', entityId: pid, after: { ...data } });
    return pid;
  });
}

/** One step up (-1) or down (+1) in the order. */
export async function moveProvider(client: PrismaClient, id: string, dir: -1 | 1, userId: string): Promise<void> {
  await client.$transaction(async (tx) => {
    const rows = await tx.aiProvider.findMany({ orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }] });
    const i = rows.findIndex((r) => r.id === id);
    const j = i + dir;
    if (i < 0 || j < 0 || j >= rows.length) return;
    [rows[i], rows[j]] = [rows[j]!, rows[i]!];
    for (let n = 0; n < rows.length; n++) await tx.aiProvider.update({ where: { id: rows[n]!.id }, data: { sortOrder: n + 1 } });
    await audit(tx, { userId, action: 'ai.provider.move', entity: 'AiProvider', entityId: id, after: { dir } });
  });
}

export async function connOfProvider(client: Client, p: { id: string; kind: string; model: string; isLocal: boolean }): Promise<Conn | null> {
  const [key, url, timeout, ver] = await Promise.all([readSecret(client, keyName(p.id)), readSecret(client, urlName(p.id)), getSetting(client, 'ai.timeoutSeconds'), getSetting(client, 'ai.anthropicVersion')]);
  const needsKey = !p.isLocal || p.kind === 'ANTHROPIC';
  if (needsKey && !key) return null;
  if (p.kind === 'OPENAI_COMPAT' && !url) return null;
  return { baseUrl: (url ?? '').trim(), key: (key ?? '').trim(), model: p.model, timeoutMs: Math.max(1, timeout) * 1000, anthropicVersion: ver };
}

export async function addUsage(client: Client, providerId: string, month: string, u: { input: number; output: number }): Promise<void> {
  await client.aiUsage.upsert({
    where: { providerId_month: { providerId, month } },
    update: { inputTokens: { increment: u.input }, outputTokens: { increment: u.output }, calls: { increment: 1 } },
    create: { providerId, month, inputTokens: u.input, outputTokens: u.output, calls: 1 },
  });
}
export { dateToDay };
