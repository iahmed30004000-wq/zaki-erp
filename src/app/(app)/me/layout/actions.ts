'use server';

import { revalidatePath } from 'next/cache';
import { requireUser } from '@/core/auth/guard';
import { db } from '@/core/db';
import { parseLayout, type Layout } from '@/core/layout/arrangement';
import { surfaceDef } from '@/core/layout/registry';
import { resetUserLayout, saveUserLayout } from '@/core/layout/store';
import { saveOwnTheme } from '@/core/layout/theme';

/** A person arranges only their own. The surface must be one the registry knows. */
export async function saveMine(surface: string, layout: Layout): Promise<void> {
  const user = await requireUser();
  if (!surfaceDef(surface)) return;
  await saveUserLayout(db, user.id, surface, parseLayout(layout));
  revalidatePath('/', 'layout');
}

export async function resetMine(surface: string): Promise<void> {
  const user = await requireUser();
  if (!surfaceDef(surface)) return;
  await resetUserLayout(db, user.id, surface);
  revalidatePath('/', 'layout');
}

export async function setMyTheme(theme: string): Promise<void> {
  const user = await requireUser();
  await saveOwnTheme(db, user.id, theme);
  revalidatePath('/', 'layout');
}
