'use server';

import { redirect } from 'next/navigation';
import { requireUser } from '@/core/auth/guard';
import { db } from '@/core/db';
import { TotpSetupError, beginTotp, disableTotp, enableTotp } from '@/core/auth/totp-setup';

export interface SecurityState {
  error?: string;
  /** The secret and address to show while the person adds it to an authenticator (not stored yet). */
  secret?: string;
  uri?: string;
}

const text = (fd: FormData, k: string) => String(fd.get(k) ?? '').trim();

export async function beginAction(): Promise<SecurityState> {
  const me = await requireUser();
  try {
    return await beginTotp(db, me.id);
  } catch (e) {
    if (e instanceof TotpSetupError) return { error: e.message };
    throw e;
  }
}

export async function enableAction(_prev: SecurityState, fd: FormData): Promise<SecurityState> {
  const me = await requireUser();
  const secret = text(fd, 'secret');
  try {
    await enableTotp(db, me.id, secret, text(fd, 'code'));
  } catch (e) {
    if (e instanceof TotpSetupError) return { error: e.message, secret, uri: text(fd, 'uri') };
    throw e;
  }
  redirect('/login'); // every session ended: sign in again, this time with the code
}

export async function disableAction(_prev: SecurityState, fd: FormData): Promise<SecurityState> {
  const me = await requireUser();
  try {
    await disableTotp(db, me.id, String(fd.get('password') ?? ''), text(fd, 'code'));
  } catch (e) {
    if (e instanceof TotpSetupError) return { error: e.message };
    throw e;
  }
  redirect('/login');
}
