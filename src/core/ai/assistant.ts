/** The free question (S19): the model may call the read tools and `propose_action`, a few steps at most; the numbers it read come back as `sources`. */
import type { PrismaClient } from '@prisma/client';
import { getSetting } from '../settings/settings';
import type { Figure } from '../proposals/kinds';
import { NoProviderError, runChain } from './chain';
import { type Answer, READY_QUESTIONS, answerReady } from './explain';
import { defsFor, runTool } from './tools';
import type { Fetcher, Msg } from './types';

export class AskError extends Error {}

const SYSTEM = [
  'إنت مساعد داخل نظام «الإدارة العامة» (مخزون، تجميع، محافظ، ربح) لتجارة دفع عند الاستلام.',
  'جاوب بالعربية البسيطة (لهجة أردنية/سورية) وبجمل قصيرة، ومن الأرقام اللي بترجعها الأدوات بس — لا تخمّن رقم ولا تحسبه من راسك.',
  'ما عندك وصول لأسماء زبائن ولا أرقامهم ولا ملاحظات نصية، ولا تطلب منها.',
  'لما بتشوف إجراء مفيد (نقل، شراء، جرد، حد تنبيه…) استعمل propose_action — هو بيكتب اقتراح بس بينتظر موافقة الإنسان، ما بينفّذ شي.',
].join(' ');

export async function ask(db: PrismaClient, o: { question: string; readyId?: string; userId: string; can: (k: string) => boolean; fetcher?: Fetcher; now?: Date }): Promise<Answer> {
  const now = o.now ?? new Date();
  const ctx = { db, now, source: 'ASSISTANT' as const, userId: o.userId, can: o.can };
  const ready = READY_QUESTIONS.find((q) => q.id === o.readyId);
  if (ready) return answerReady(ctx, ready.id);
  const question = o.question.trim().replace(/\s+/g, ' ');
  const [maxChars, maxSteps, maxTokens] = await Promise.all([getSetting(db, 'ai.maxQuestionChars'), getSetting(db, 'ai.maxSteps'), getSetting(db, 'ai.maxAnswerTokens')]);
  if (!question) throw new AskError('اكتب سؤالك');
  if (question.length > maxChars) throw new AskError(`السؤال أطول من ${maxChars} حرف`);
  const messages: Msg[] = [{ role: 'user', text: question }];
  const sources: Figure[] = [];
  const proposalIds: string[] = [];
  const notes: string[] = [];
  const tools = defsFor(o.can);
  let provider: string | null = null;
  for (let step = 0; step < maxSteps; step++) {
    const r = await runChain(db, { system: SYSTEM, messages, tools, maxTokens }, { fetcher: o.fetcher, now });
    provider = r.provider.name;
    for (const t of r.tried) notes.push(`${t.name}: ${t.why}`);
    if (r.reply.calls.length === 0) return { text: r.reply.text.trim() || 'ما لقيت جواب', sources, proposalIds, provider, notes };
    messages.push({ role: 'assistant', text: r.reply.text, calls: r.reply.calls });
    const results = [];
    for (const c of r.reply.calls) {
      const t = await runTool(ctx, c.name, c.args);
      if (t.out) { sources.push(...t.out.figures); if (t.out.proposalId) proposalIds.push(t.out.proposalId); }
      results.push({ id: c.id, name: c.name, content: t.text, isError: !t.ok });
    }
    messages.push({ role: 'tool', results });
  }
  return { text: 'السؤال احتاج خطوات أكثر من المسموح. جرّب تسأله بشكل أبسط.', sources, proposalIds, provider, notes };
}

export { NoProviderError };
