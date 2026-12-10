'use server';

import { requirePermission } from '@/core/auth/guard';
import { db } from '@/core/db';
import { ask, AskError, NoProviderError } from '@/core/ai/assistant';
import type { Figure } from '@/core/proposals/kinds';
import { listProposals } from '@/core/proposals/view';

export interface AskState { error?: string; text?: string; sources?: Figure[]; proposals?: { id: string; sentence: string }[]; provider?: string | null; asked?: string }

export async function askAction(_prev: AskState, fd: FormData): Promise<AskState> {
  const me = await requirePermission('ai.use');
  const readyId = String(fd.get('ready') ?? '') || undefined;
  const question = String(fd.get('question') ?? '');
  try {
    const a = await ask(db, { question, readyId, userId: me.id, can: (k) => me.permissions.has(k) });
    const cards = a.proposalIds.length ? (await listProposals(db, { take: 100 })).filter((c) => a.proposalIds.includes(c.id)) : [];
    return { text: a.text, sources: a.sources, proposals: cards.map((c) => ({ id: c.id, sentence: c.sentence })), provider: a.provider, asked: readyId ? undefined : question.trim() };
  } catch (e) {
    if (e instanceof AskError) return { error: e.message };
    if (e instanceof NoProviderError) {
      return { error: e.code === 'NONE' ? 'ما في مزوّد ذكاء مربوط — الأسئلة الجاهزة شغّالة، وللسؤال بكلامك اربط مزوّد من «المزوّدون».' : `المزوّدين ما اشتغلوا: ${e.tried.map((t) => `${t.name} (${t.why})`).join('، ')}. الأسئلة الجاهزة شغّالة.` };
    }
    throw e;
  }
}
