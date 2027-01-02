'use server';

import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { requirePermission } from '@/core/auth/guard';
import { db } from '@/core/db';
import { RateInputError, baseCurrency, cleanWeekend, heldCodes, isCode, normCode, parseHolidays, parseList, setManualRate } from '@/core/rates/rates';
import { checkRateJump } from '@/core/rates/jump';
import { PROVIDER_LINK_KEY, refreshRates } from '@/core/rates/refresh-job';
import { rateWaitingSafely, ratingSentence } from '@/core/stock/rating-pass';
import { getSetting, putSecret, setSetting } from '@/core/settings/settings';

export interface RateState {
  error?: string;
  ok?: boolean;
  note?: string;
  /** The typed rate is far from the last known one: say it, and save only when the person confirms. */
  confirm?: string;
  /** What was asked about (day, currency, rate): sent back with «أكّد وسجّل», so a changed figure is asked again. */
  confirmKey?: string;
}

const SetRate = z.object({ code: z.string(), day: z.string(), rate: z.string() });

export async function setRate(_prev: RateState, formData: FormData): Promise<RateState> {
  const me = await requirePermission('rates.manage');
  const parsed = SetRate.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { error: 'اكتب السعر' };
  const key = `${parsed.data.day}|${parsed.data.code}|${parsed.data.rate.trim()}`;
  if (String(formData.get('confirm') ?? '') !== key) {
    const jump = await checkRateJump(db, parsed.data);
    if (jump.needsConfirm) return { confirm: jump.sentence, confirmKey: key };
  }
  try {
    await setManualRate(db, { ...parsed.data, userId: me.id });
    const code = normCode(parsed.data.code);
    const list = await heldCodes(db);
    const hold = formData.get('hold') === 'on';
    if (hold !== list.includes(code)) await setSetting(db, 'rates.holdTyped', (hold ? [...list, code] : list.filter((c) => c !== code)).join(','), me.id);
  } catch (e) {
    if (e instanceof RateInputError) return { error: e.message };
    throw e;
  }
  // Fix 1e: lines that waited for this rate (a receipt from a wallet in this currency) are rated now, and a batch that waited for them is priced
  const rating = await rateWaitingSafely(db, { code: parsed.data.code, day: parsed.data.day, userId: me.id });
  revalidatePath('/admin/rates');
  const note = rating.error ?? ratingSentence(rating.report);
  return note ? { ok: true, note } : { ok: true };
}

export async function addCurrency(_prev: RateState, formData: FormData): Promise<RateState> {
  const me = await requirePermission('rates.manage');
  const code = normCode(String(formData.get('code') ?? ''));
  if (!isCode(code)) return { error: 'رمز العملة 3 لـ5 أحرف إنجليزي، مثل EUR' };
  if (code === (await baseCurrency(db))) return { error: 'هاي عملة الأساس' };
  const list = parseList(await getSetting(db, 'rates.currencies'));
  if (!list.includes(code)) await setSetting(db, 'rates.currencies', [...list, code].join(','), me.id);
  revalidatePath('/admin/rates');
  return { ok: true };
}

export async function saveProvider(_prev: RateState, formData: FormData): Promise<RateState> {
  const me = await requirePermission('rates.manage');
  const url = String(formData.get('url') ?? '').trim();
  if (!z.string().url().safeParse(url).success || !url.startsWith('https://')) return { error: 'الرابط لازم يبدأ بـ https://' };
  await putSecret(db, PROVIDER_LINK_KEY, url, me.id);
  revalidatePath('/admin/rates');
  return { ok: true };
}

export async function refreshNow(): Promise<RateState> {
  const me = await requirePermission('rates.manage');
  const r = await refreshRates(db, { force: true, userId: me.id });
  revalidatePath('/admin/rates');
  if (r.status === 'NO_PROVIDER') return { error: 'ما في مصدر مكتوب: اكتب رابط المصدر أول' };
  if (r.status === 'FAILED') return { error: r.reason };
  if (r.status === 'OK') return { ok: true, note: r.written.length ? ['انجابت الأسعار', r.rated].filter(Boolean).join(' — ') : 'ما في عملة بتنجاب تلقائي' };
  return { ok: true };
}

export async function saveAutoRating(_prev: RateState, formData: FormData): Promise<RateState> {
  const me = await requirePermission('rates.manage');
  const on = formData.get('on') === 'on';
  await setSetting(db, 'rates.rateWaitingByAuto', on, me.id);
  // turning it on rates what the fetched rates can already reach
  const rating = on ? await rateWaitingSafely(db, { userId: me.id }) : null;
  revalidatePath('/admin/rates');
  const note = rating ? (rating.error ?? ratingSentence(rating.report)) : null;
  return note ? { ok: true, note } : { ok: true };
}

/** «سعر قديم» (decision 6 of 26/12): a day with no rate reads the last known rate of the few days before it. On or off, and how many days back. */
export async function saveCarry(_prev: RateState, formData: FormData): Promise<RateState> {
  const me = await requirePermission('rates.manage');
  const on = formData.get('on') === 'on';
  const days = String(formData.get('days') ?? '').trim();
  if (!/^\d{1,2}$/.test(days) || days === '0') return { error: 'اكتب عدد الأيام رقم صحيح من 1 لـ99' };
  const holidays = parseHolidays(String(formData.get('holidays') ?? ''));
  if (holidays.bad) return { error: `التاريخ «${holidays.bad}» مو مفهوم — اكتب كل عطلة هيك: 2027-01-01` };
  await setSetting(db, 'rates.carryMaxDays', Number(days), me.id);
  await setSetting(db, 'rates.weekendDays', cleanWeekend(formData.getAll('weekend').map(String)), me.id);
  await setSetting(db, 'rates.holidays', holidays.days.join(','), me.id);
  await setSetting(db, 'rates.carryLastKnown', on, me.id);
  revalidatePath('/admin/rates');
  return { ok: true };
}
