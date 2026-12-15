/**
 * The daily fetch of automatic rates. The provider's link is typed by the owner on the rates screen and stored sealed (it may carry a key);
 * this file never knows a provider's name. Once in 24 hours, success or not (the once-a-day gate of OMS `exchange-rates-core.ts › mayTryNow`,
 * zaki-ai-OSM @ 7cc5527). A failed fetch writes nothing: yesterday's rate stays what the screen shows, flagged «أمس».
 *
 * The answer the link must give: `{ "base_code": "XXX", "rates": { "AAA": 1.23, … } }` — «one unit of base_code is worth rates[AAA] units
 * of AAA» (the shape of the open exchange-rate feeds). Any other shape is refused and written nowhere.
 */
import type { Prisma, PrismaClient } from '@prisma/client';
import { audit } from '../audit/log';
import { getSetting, readSecret } from '../settings/settings';
import { type Dec, D, Decimal } from '../money/decimal';
import { roundTo } from '../money/round';
import { ratingSentence, rateWaitingSafely } from '../stock/rating-pass';
import { baseCurrency, dayToDate, isCode, knownCurrencies, manualOnlyCodes, normCode, todayOf } from './rates';

type Client = PrismaClient | Prisma.TransactionClient;

export const PROVIDER_LINK_KEY = 'rates.providerUrl';
export const REFRESH_EVERY_MS = 24 * 60 * 60 * 1000;
const FETCH_TIMEOUT_MS = 8000;
const MAX_BODY_CHARS = 1_000_000;

export interface ProviderAnswer {
  baseCode: string;
  /** units of `code` for ONE unit of baseCode */
  rates: Map<string, Dec>;
}

/** Reads the provider's JSON strictly. A number that is not positive and finite is dropped; an answer with nothing usable is null. */
export function readProviderAnswer(body: unknown): ProviderAnswer | null {
  if (!body || typeof body !== 'object') return null;
  const b = body as { base_code?: unknown; base?: unknown; rates?: unknown };
  const baseRaw = typeof b.base_code === 'string' ? b.base_code : typeof b.base === 'string' ? b.base : '';
  const baseCode = normCode(baseRaw);
  if (!isCode(baseCode) || !b.rates || typeof b.rates !== 'object') return null;
  const rates = new Map<string, Dec>();
  for (const [k, v] of Object.entries(b.rates as Record<string, unknown>)) {
    const code = normCode(k);
    if (!isCode(code)) continue;
    // JSON numbers arrive as JS numbers; they are turned into text at once and from then on are Decimals. The provider's own digits are all we have.
    const text = typeof v === 'string' ? v : typeof v === 'number' && Number.isFinite(v) ? String(v) : '';
    let d: Dec;
    try {
      d = D(text.includes('e') || text.includes('E') ? new Decimal(text).toString() : text);
    } catch {
      continue;
    }
    if (d.greaterThan(0)) rates.set(code, d);
  }
  if (rates.size === 0) return null;
  return { baseCode, rates };
}

/** Base units per one unit of `code`, from a provider that quotes against its own base. Null when the provider cannot say. */
export function ratePerUnit(answer: ProviderAnswer, code: string, base: string): Dec | null {
  const per = (c: string): Dec | null => (c === answer.baseCode ? new Decimal(1) : answer.rates.get(c) ?? null);
  const unitsOfCode = per(code);
  const unitsOfBase = per(base);
  if (!unitsOfCode || !unitsOfBase) return null;
  return roundTo(unitsOfBase.dividedBy(unitsOfCode), 12);
}

export type RefreshResult =
  | { status: 'NO_PROVIDER' }
  | { status: 'TOO_SOON' }
  | { status: 'FAILED'; reason: string }
  | { status: 'OK'; written: string[]; skipped: string[]; /** Fix 1e: what the fetched rates finished (lines that were waiting for a rate), as a sentence. */ rated?: string | null };

export async function refreshRates(
  client: Client,
  opts: { now?: Date; force?: boolean; fetcher?: typeof fetch; userId?: string | null } = {}
): Promise<RefreshResult> {
  const now = opts.now ?? new Date();
  const url = await readSecret(client, PROVIDER_LINK_KEY);
  if (!url) return { status: 'NO_PROVIDER' };

  if (!opts.force) {
    const last = await getSetting(client, 'rates.attemptedAt');
    const t = last ? Date.parse(last) : Number.NaN;
    if (Number.isFinite(t) && now.getTime() - t < REFRESH_EVERY_MS) return { status: 'TOO_SOON' };
  }
  await putState(client, 'rates.attemptedAt', now.toISOString());

  const fail = async (reason: string): Promise<RefreshResult> => {
    await putState(client, 'rates.lastError', reason);
    return { status: 'FAILED', reason };
  };

  let target: URL;
  try {
    target = new URL(url);
  } catch {
    return fail('رابط المصدر غير صحيح');
  }
  if (target.protocol !== 'https:') return fail('رابط المصدر لازم يبدأ بـ https');

  let body: unknown;
  try {
    const res = await (opts.fetcher ?? fetch)(target, { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS), redirect: 'error', headers: { accept: 'application/json' } });
    if (!res.ok) return fail('المصدر ما رد');
    const text = await res.text();
    if (text.length > MAX_BODY_CHARS) return fail('جواب المصدر كبير كثير');
    body = JSON.parse(text);
  } catch {
    return fail('ما قدرنا نوصل للمصدر');
  }

  const answer = readProviderAnswer(body);
  if (!answer) return fail('شكل جواب المصدر مو مفهوم');

  const base = await baseCurrency(client);
  const day = await todayOf(client, now);
  const never = await manualOnlyCodes(client);
  const written: string[] = [];
  const skipped: string[] = [];
  for (const code of await knownCurrencies(client)) {
    if (code === base) continue;
    if (never.includes(code)) {
      skipped.push(code);
      continue;
    }
    const rate = ratePerUnit(answer, code, base);
    if (!rate || !rate.greaterThan(0)) {
      skipped.push(code);
      continue;
    }
    const date = dayToDate(day);
    await client.exchangeRate.upsert({
      where: { date_currencyCode_kind: { date, currencyCode: code, kind: 'AUTO' } },
      create: { date, currencyCode: code, kind: 'AUTO', rate: rate.toString(), source: 'auto', createdById: opts.userId ?? null },
      update: { rate: rate.toString(), source: 'auto' },
    });
    written.push(code);
  }
  await putState(client, 'rates.lastError', '');
  await audit(client, { userId: opts.userId ?? null, action: 'rate.refresh', entity: 'ExchangeRate', entityId: day, after: { written, skipped } });
  // Fix 1e: lines written without a rate (a country's own currency) get the day's rate now; a failure here never undoes the fetch (the rates are saved, a later pass finds the rest)
  const rating = written.length ? await rateWaitingSafely(client, { userId: opts.userId ?? null }) : null;
  const rated = rating ? (rating.error ?? ratingSentence(rating.report)) : null;
  return rated ? { status: 'OK', written, skipped, rated } : { status: 'OK', written, skipped };
}

/** Bookkeeping settings are written without an audit row each (they would drown the log); the refresh itself is audited. */
async function putState(client: Client, key: 'rates.attemptedAt' | 'rates.lastError', value: string) {
  await client.setting.upsert({ where: { key }, create: { key, value }, update: { value } });
}
