'use server';

import { revalidatePath } from 'next/cache';
import { requirePermission } from '@/core/auth/guard';
import { db } from '@/core/db';
import { NoProviderError, runChain } from '@/core/ai/chain';
import { ProviderInputError, moveProvider, saveProvider } from '@/core/ai/providers';

export interface ProviderState { error?: string; ok?: boolean; message?: string }
const text = (fd: FormData, k: string) => String(fd.get(k) ?? '').trim();

export async function saveProviderAction(_prev: ProviderState, fd: FormData): Promise<ProviderState> {
  const me = await requirePermission('ai.settings');
  const budget = text(fd, 'budget') === '' ? 0 : Number(text(fd, 'budget'));
  try {
    await saveProvider(db, text(fd, 'id') || null, {
      name: text(fd, 'name'), kind: text(fd, 'kind'), model: text(fd, 'model'), isLocal: fd.get('isLocal') === 'on', enabled: fd.get('enabled') === 'on',
      monthlyBudgetK: Number.isFinite(budget) ? budget : -1, key: text(fd, 'key'), url: text(fd, 'url'),
    }, me.id);
  } catch (e) {
    if (e instanceof ProviderInputError) return { error: e.message };
    throw e;
  }
  revalidatePath('/ai/providers');
  return { ok: true };
}

export async function moveProviderAction(id: string, dir: -1 | 1): Promise<ProviderState> {
  const me = await requirePermission('ai.settings');
  await moveProvider(db, id, dir === -1 ? -1 : 1, me.id);
  revalidatePath('/ai/providers');
  return { ok: true };
}

/** «جرّب»: one tiny question through this provider alone — the answer is only «شغّال» or the plain reason it is not. */
export async function testProviderAction(id: string): Promise<ProviderState> {
  await requirePermission('ai.settings');
  try {
    await runChain(db, { system: 'رد بكلمة وحدة بس.', messages: [{ role: 'user', text: 'تمام؟' }], tools: [], maxTokens: 16 }, { only: id });
    return { ok: true, message: 'المزوّد ردّ — شغّال' };
  } catch (e) {
    if (e instanceof NoProviderError) return { error: e.tried[0] ? `ما اشتغل: ${e.tried[0].why}` : 'المزوّد مطفي أو مو جاهز' };
    throw e;
  }
}
