'use server';

import { revalidatePath } from 'next/cache';
import { requirePermission } from '@/core/auth/guard';
import { db } from '@/core/db';
import { createToken, revokeToken, TokenError } from '@/core/doors/auth';

export interface TokenState {
  error?: string;
  ok?: boolean;
  /** Shown once, here, and nowhere else: the key in plain text. */
  key?: string;
  name?: string;
}

/** Makes a key. The words «يقرا الأسعار» and the money scopes need the cost key of the person making it; the key itself is returned once. */
export async function createTokenAction(_prev: TokenState, fd: FormData): Promise<TokenState> {
  const me = await requirePermission('links.manage');
  try {
    const r = await createToken(
      db,
      { name: String(fd.get('name') ?? ''), system: String(fd.get('system') ?? ''), scopes: fd.getAll('scope').map(String), withCosts: fd.get('costs') === 'on', makerHasCosts: me.permissions.has('costs.view') },
      me.id
    );
    revalidatePath('/links/tokens');
    return { ok: true, key: r.key, name: String(fd.get('name') ?? '').trim() };
  } catch (e) {
    if (e instanceof TokenError) return { error: e.message };
    throw e;
  }
}

export async function revokeTokenAction(id: string): Promise<TokenState> {
  const me = await requirePermission('links.manage');
  try {
    await revokeToken(db, id, me.id);
    revalidatePath('/links/tokens');
    return { ok: true };
  } catch (e) {
    if (e instanceof TokenError) return { error: e.message };
    throw e;
  }
}
