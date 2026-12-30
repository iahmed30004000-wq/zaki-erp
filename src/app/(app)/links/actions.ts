'use server';

import { revalidatePath } from 'next/cache';
import { after } from 'next/server';
import { requirePermission } from '@/core/auth/guard';
import { db } from '@/core/db';
import { BUILT_LINKS, OMS, WORKSPACE } from '@/core/links/contract';
import { acceptGap, skipStuck } from '@/core/links/inbox';
import { enqueueFullMirror, importRegistry } from '@/core/links/mirror';
import { checkUrl, connOf, LinkError, omsGet } from '@/core/links/oms-client';
import { enqueueAllLinks } from '@/core/links/push/all-links';
import { pullEvents, pullRegistry, testConnection } from '@/core/links/pull';
import { saveLink } from '@/core/links/state';
import { getSetting, setSetting } from '@/core/settings/settings';
import { runLinkPass } from '@/jobs/pass';

export interface LinkState {
  error?: string;
  ok?: boolean;
  note?: string;
}

const text = (fd: FormData, k: string) => String(fd.get(k) ?? '').trim();

/** Saves the card. A blank field keeps what is stored (a stored key is never shown back, so nothing has to be retyped). */
export async function saveLinkAction(code: string, _prev: LinkState, fd: FormData): Promise<LinkState> {
  const me = await requirePermission('links.manage');
  const link = await db.systemLink.findUnique({ where: { code } });
  if (!link || !(link.ready || BUILT_LINKS.includes(code))) return { error: 'هاد الربط لسا ما انبنى' };
  const url = text(fd, 'url');
  if (url) {
    const hosts = (await getSetting(db, 'links.insecureHosts')).split(',').map((h) => h.trim().toLowerCase()).filter(Boolean);
    try {
      checkUrl({ baseUrl: url, insecureHosts: hosts });
    } catch (e) {
      return { error: e instanceof LinkError ? e.message : 'الرابط مش مكتوب صح' };
    }
  }
  const enabled = fd.get('enabled') === 'on';
  await db.$transaction(async (tx) => {
    await saveLink(tx, code, { url, key: text(fd, 'key'), signing: text(fd, 'signing'), enabled }, me.id);
    // Switching it on tells the other side everything the ERP is master of, once (an upsert by id, so repeating it is harmless).
    if (enabled && !link.enabled && code === OMS) {
      await enqueueFullMirror(tx);
      await enqueueAllLinks(tx); // after the mirror: the warehouses are there before their links
    }
  });
  if (enabled) after(() => runLinkPass(db, { withRegistry: true }).catch(() => undefined));
  revalidatePath('/links');
  return { ok: true };
}

export async function testLinkAction(code: string): Promise<LinkState> {
  await requirePermission('links.manage');
  if (code === WORKSPACE) return testWorkspace();
  if (code !== OMS) return { error: 'هاد الربط لسا ما انبنى' };
  const r = await testConnection(db);
  revalidatePath('/links');
  return r.ok ? { ok: true, note: r.message } : { error: r.message };
}

export async function pullNowAction(): Promise<LinkState> {
  await requirePermission('links.manage');
  const reg = await pullRegistry(db);
  const ev = await pullEvents(db);
  revalidatePath('/links');
  revalidatePath('/general/stores');
  if (ev.status === 'FAILED') return { error: ev.reason };
  if (reg.status === 'FAILED') return { error: reg.reason };
  return { ok: true, note: ev.status === 'OK' ? `انجاب ${ev.stored} حدث جديد` : 'الربط مطفي' };
}

export async function importRegistryAction(): Promise<LinkState> {
  const me = await requirePermission('links.manage');
  const r = await importRegistry(db, me.id);
  revalidatePath('/links');
  revalidatePath('/general/[list]', 'page');
  if (r.countries + r.warehouses === 0 && r.conflicts.length) return { error: r.conflicts[0] };
  return { ok: true, note: `انضاف ${r.countries} بلد و${r.warehouses} مخزن${r.conflicts.length ? `، و${r.conflicts.length} ما انضافوا` : ''}` };
}

export async function pushMirrorAction(): Promise<LinkState> {
  await requirePermission('links.manage');
  // the mirror first, then every link (which item each product is, which warehouses serve each store): «جهّز العدّاد» there needs them
  const { n, links } = await db.$transaction(async (tx) => ({ n: await enqueueFullMirror(tx), links: await enqueueAllLinks(tx) }));
  after(() => runLinkPass(db).catch(() => undefined));
  revalidatePath('/links');
  const any = n > 0 || links.products || links.stores > 0;
  return { ok: true, note: any ? 'انبعتت البلدان والمخازن وروابط المنتجات والمتاجر' : 'ما في شي ينبعت' };
}

export async function acceptGapAction(): Promise<LinkState> {
  const me = await requirePermission('links.manage');
  const seq = await acceptGap(db, OMS, me.id);
  after(() => runLinkPass(db).catch(() => undefined));
  revalidatePath('/links');
  return seq === null ? { error: 'ما في فجوة' } : { ok: true };
}

export async function skipStuckAction(): Promise<LinkState> {
  const me = await requirePermission('links.manage');
  const seq = await skipStuck(db, OMS, me.id);
  after(() => runLinkPass(db).catch(() => undefined));
  revalidatePath('/links');
  return seq === null ? { error: 'ما في حدث عالق' } : { ok: true };
}

/** «جرّب الاتصال» of the task system's card: asks for its boards and says how many came back. Nothing is written on either side. */
async function testWorkspace(): Promise<LinkState> {
  const conn = await connOf(db, WORKSPACE);
  if (!conn) return { error: 'اكتب عنوان النظام والمفتاح أول' };
  try {
    const ans = await omsGet(conn, 'api/v1/boards', {});
    const n = Array.isArray((ans.json as { data?: unknown } | null)?.data) ? ((ans.json as { data: unknown[] }).data.length) : 0;
    return { ok: true, note: `اتصل تمام — لقى ${n} لوحة` };
  } catch (e) {
    return { error: e instanceof LinkError ? e.message : 'ما اتصل' };
  }
}

/** «تحديث عدّاد نظام الطلبات»: auto (on only with the stand-in), on, or off. Nothing is sent to the counter while it is off. */
export async function savePushCountersAction(_prev: LinkState, fd: FormData): Promise<LinkState> {
  const me = await requirePermission('links.manage');
  const v = text(fd, 'mode');
  if (v !== 'auto' && v !== 'on' && v !== 'off') return { error: 'اختار واحد من الثلاثة' };
  await setSetting(db, 'links.oms.pushCounters', v, me.id);
  revalidatePath('/links');
  return { ok: true };
}
