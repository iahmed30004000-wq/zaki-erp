'use server';

import { revalidatePath } from 'next/cache';
import { notFound } from 'next/navigation';
import { requirePermission } from '@/core/auth/guard';
import { db } from '@/core/db';
import { listOf } from '@/core/registry/lists';
import { RegistryError, createRow, setActive, updateRow, type Raw } from '@/core/registry/service';

export interface ListState {
  error?: string;
  ok?: boolean;
}

/** The key that guards this list: asking for a list that does not exist is a 404, never a guess. */
function permissionOf(key: string): string {
  const def = listOf(key);
  if (!def) notFound();
  return def.permission;
}

const raw = (fd: FormData): Raw => Object.fromEntries([...fd.entries()].filter(([, v]) => typeof v === 'string')) as Raw;

export async function createListRow(key: string, _prev: ListState, formData: FormData): Promise<ListState> {
  const me = await requirePermission(permissionOf(key));
  try {
    await createRow(db, listOf(key)!.key, raw(formData), me.id);
  } catch (e) {
    if (e instanceof RegistryError) return { error: e.message };
    throw e;
  }
  revalidatePath(`/general/${key}`);
  return { ok: true };
}

export async function updateListRow(key: string, id: string, _prev: ListState, formData: FormData): Promise<ListState> {
  const me = await requirePermission(permissionOf(key));
  try {
    await updateRow(db, listOf(key)!.key, id, raw(formData), me.id);
  } catch (e) {
    if (e instanceof RegistryError) return { error: e.message };
    throw e;
  }
  revalidatePath(`/general/${key}`);
  return { ok: true };
}

export async function setListActive(key: string, id: string, active: boolean): Promise<ListState> {
  const me = await requirePermission(permissionOf(key));
  try {
    await setActive(db, listOf(key)!.key, id, active, me.id);
  } catch (e) {
    if (e instanceof RegistryError) return { error: e.message };
    throw e;
  }
  revalidatePath(`/general/${key}`);
  return { ok: true };
}
