/**
 * The fallback chain (S19): the enabled providers in the owner's order; one without its key, or whose month's budget is spent, is skipped; one that fails hands over to the
 * next. With none linked every screen still works — this only throws `NoProviderError`, and the callers say so in plain words.
 */
import type { PrismaClient } from '@prisma/client';
import { type ProviderCard, addUsage, connOfProvider, listProviders, monthOf } from './providers';
import { complete as anthropic } from './providers/anthropic';
import { complete as openai } from './providers/openai-compat';
import { type Fetcher, ProviderError, type Reply, type Request } from './types';

export class NoProviderError extends Error {
  constructor(public code: 'NONE' | 'ALL_FAILED', public tried: { name: string; why: string }[]) {
    super(code === 'NONE' ? 'ما في مزوّد ذكاء مربوط' : 'كل المزوّدين فشلوا');
  }
}

export interface ChainResult { reply: Reply; provider: { id: string; name: string }; tried: { name: string; why: string }[] }

export async function runChain(db: PrismaClient, req: Request, o: { fetcher?: Fetcher; now?: Date; only?: string } = {}): Promise<ChainResult> {
  const now = o.now ?? new Date();
  const cards = (await listProviders(db, now)).filter((c) => (o.only ? c.id === o.only : true));
  const tried: { name: string; why: string }[] = [];
  const usable: ProviderCard[] = [];
  for (const c of cards) {
    if (c.state === 'READY') usable.push(c);
    else if (c.state === 'BUDGET') tried.push({ name: c.name, why: 'الميزانية خلصت' });
    else if (c.state === 'NO_KEY') tried.push({ name: c.name, why: 'ما إله مفتاح' });
  }
  if (usable.length === 0) throw new NoProviderError(tried.length ? 'ALL_FAILED' : 'NONE', tried);
  const month = await monthOf(db, now);
  for (const c of usable) {
    const conn = await connOfProvider(db, c);
    if (!conn) { tried.push({ name: c.name, why: 'ما إله مفتاح' }); continue; }
    try {
      const reply = await (c.kind === 'ANTHROPIC' ? anthropic : openai)(conn, req, o.fetcher ?? fetch);
      await addUsage(db, c.id, month, reply.usage);
      return { reply, provider: { id: c.id, name: c.name }, tried };
    } catch (e) {
      tried.push({ name: c.name, why: e instanceof ProviderError ? e.message : 'فشل' });
    }
  }
  throw new NoProviderError('ALL_FAILED', tried);
}
