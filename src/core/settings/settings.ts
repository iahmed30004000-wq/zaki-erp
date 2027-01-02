import type { Prisma, PrismaClient } from '@prisma/client';
import { hintOf, seal, unseal } from '../crypto/seal';
import { audit } from '../audit/log';

type Client = PrismaClient | Prisma.TransactionClient;

/**
 * Every number, label, list and threshold of the business is a row here (or in a table the owner edits) —
 * never a constant in code. The defaults below are only what a screen shows before the owner has typed one.
 */
export const SETTING_DEFAULTS = {
  'auth.sessionDays': 14,
  'auth.maxFailures': 5,
  'auth.lockSeconds': 300,
  /** The currency every ledger line is also written in (02 §5.2). A labelled sample until the owner types his own. */
  baseCurrency: 'USD',
  /** The zone whose midnight starts a new day for rates and entries (a labelled sample). */
  timezone: 'Asia/Amman',
  /** Currencies the rates screen shows besides the base one, comma separated. The owner adds and removes from the screen. */
  'rates.currencies': 'JOD,SYP',
  /** Currencies that are never taken from the provider, only typed by the owner (a source's figure would be wrong for them). */
  'rates.manualOnly': 'SYP',
  /** An automatic rate older than this many days is flagged on the screen. */
  'rates.staleDays': 3,
  /** A typed rate that differs from the last known one of that currency by more than this percent asks «are you sure?» before it is saved (it rates every waiting movement of the day for good). 0 = never ask. */
  'rates.confirmJumpPercent': 30,
  /** Movements that wait for a rate are rated with the fetched (automatic) rate when no typed one exists. Off = only a rate the owner typed rates them (they keep waiting). On is what the system always did. */
  'rates.rateWaitingByAuto': true,
  /** A day with no rate (a weekend, a holiday) takes the last known rate of the few days before, marked «سعر قديم» (decision 6 of 26/12). Off = such a day is refused or waits, as before. */
  'rates.carryLastKnown': true,
  /** How many days back «سعر قديم» may reach; an older gap is refused or waits for a typed rate. */
  'rates.carryMaxDays': 3,
  /** The days of the week off (0 = Sunday … 6 = Saturday, comma separated): only on these, and on `rates.holidays`, a day with no rate takes the last known one. A labelled sample the owner changes. */
  'rates.weekendDays': '5,6',
  /** Public holidays (YYYY-MM-DD, comma separated) that count like the weekend for «سعر قديم». Empty until the owner types them. */
  'rates.holidays': '',
  /** Currencies whose typed rate stays in use until another one is typed, however many days pass (the owner, 1/1/2027: «سويها انت»). Ticked on the rate's own form. */
  'rates.holdTyped': 'SYP,USDT',
  /** Bookkeeping of the daily fetch: when it was last tried, and the last failure (empty = none). Written by the job only. */
  'rates.attemptedAt': '',
  'rates.lastError': '',
  /** Links (02 §10). Hosts, comma separated, that may be spoken to without https (the owner's own network). Loopback is always allowed. */
  'links.insecureHosts': '',
  /** How many events one call of the events door asks for (the contract caps it at 500). */
  'links.pageSize': 200,
  /** How many pages one run of the pull takes before it lets go (the next run, a minute later, takes the rest). */
  'links.maxPagesPerRun': 20,
  /** A link that has been failing this long turns red on the screen. */
  'links.redAfterMinutes': 60,
  /** The wait after a failed delivery doubles from the first figure up to the second, in seconds; there is no cap on the number of tries. */
  'links.retryBaseSeconds': 5,
  'links.retryMaxSeconds': 900,
  /** A call to another system that takes longer than this fails and is retried. */
  'links.timeoutSeconds': 10,
  /** How often the background runner pulls and delivers. A poke from the other system makes it sooner. */
  'links.pullEverySeconds': 60,
  /** When the first import of countries and warehouses from the order system was done (empty = not yet). */
  'links.registryImportedAt': '',
  /** Whether the ERP tells the counter of the order system what it receives and issues (02 §3.6): `auto` = on for the stand-in, off for a real order system until the owner turns it on; `on`; `off`. */
  'links.oms.pushCounters': 'auto',
  /** The time of day (store time, «HH:MM») the nightly «مطابقة المخزون» runs. */
  'reconcile.at': '03:30',
  /** How many differences «مطابقة المخزون» shows on the screen before «المزيد». */
  'reconcile.pageSize': 50,
  /** A red card on the home screen when the last «مطابقة المخزون» left open differences at or over `reconcile.alertMinQty` (off by default). */
  'reconcile.alertOn': false,
  /** The size of a difference (in units, either direction) from which the alert speaks; 0 = every difference. */
  'reconcile.alertMinQty': 1,
  /** «جاهزية الربط»: how many days in a row «مطابقة المخزون» must be clean for a country before it may be switched on (05 §7: seven). */
  'links.goLiveCleanDays': 7,
  /** Items (02 §2). A new item's code starts with this (a labelled sample the owner changes), and its unit is the one with this name until he picks another. */
  'items.skuPrefix': 'ITM-',
  'items.defaultUnitName': 'عدد',
  /** Wallets (02 §5.3). A transfer's number is this prefix and six digits; its commission and an opening count's day follow the owner's words. */
  'wallets.transferPrefix': 'T-',
  /** The expense type a transfer's commission is booked under (picked by name from «أنواع المصاريف»). */
  'wallets.transferCommissionType': 'عمولات تحويل',
  /** The earliest day a movement may be dated: before it is a typing slip, not a late registration. */
  'wallets.earliestDay': '2020-01-01',
  /** A word of explanation for a closing difference is at least this many characters. */
  'closing.minExplanationChars': 3,
  /** How many movements a wallet page draws before «أقدم». */
  'wallets.pageSize': 40,
  /** Expenses (02 §5.6). Every share of a split is rounded to this many places of the base currency; the leftover goes to the biggest share. */
  'expenses.allocationPlaces': 2,
  /** How many expenses the list draws before «أقدم». */
  'expenses.pageSize': 40,
  /** Partners (02 §5.9). Entitlements and balances are shown, and the profit is cut between the shares, to this many places of the base currency. */
  'partners.places': 2,
  /** How many partner moves the list draws before «أقدم». */
  'partners.pageSize': 40,
  /** Stock (02 §4). A batch's number is this prefix and six digits. */
  'stock.batchPrefix': 'B-',
  /** A receipt's written reason for having no photo is at least this many characters. */
  'stock.minProofNoteChars': 3,
  /** The biggest receipt photo, in kilobytes. */
  'stock.proofMaxKb': 4096,
  /** The expense type a price difference on goods that already left is booked under (picked by name from «أنواع المصاريف»). */
  'stock.priceDifferenceType': 'فرق أسعار الدفعات',
  /** How many batches or moves a list draws before «أقدم». */
  'stock.pageSize': 40,
  'assembly.numberPrefix': 'A-',
  'transfers.numberPrefix': 'N-',
  'transfers.pageSize': 40,
  'damage.numberPrefix': 'D-',
  'damage.pageSize': 40,
  'damage.minNoteChars': 6,
  'damage.transitReason': 'ضياع بالنقل',
  /** The reason a damage order opened by itself for a damaged or missing return carries (picked by name from «أسباب الإتلاف»; the first active one when this name is gone). */
  'damage.returnReason': 'مرتجع تالف',
  'receivables.numberPrefix': 'R-',
  /** The name an authenticator app shows beside the six-digit code of this site. */
  'auth.totpIssuer': 'الإدارة العامة',
  /** The expense type that takes a gap between a statement and its receipts. */
  'statement.gapExpenseType': 'فرق تحصيل',
  /** Off = units that shipped before their batch had a price keep no cost for ever (their share sits in the price-difference expense). On = that share moves to «مشحون» / the cost of goods and the lot learns its cost. */
  'stock.valueShippedLotsAtLatePrice': false,
  /** Off = a courier statement clears at the rate of each receipt's day and a small base residue can stay on its receivable. On = one more entry sweeps the residue to «فرق صرف» when the statement closes. */
  'statements.clearAtBookedRate': false,
  /** Off = an entry of three or more lines that rounds to a few millionths off zero after rating stays unrated and is reported. On = that residue (up to `ledger.roundingResidueMax`) goes on the entry's biggest line. */
  'ledger.sweepRoundingResidue': false,
  /** Off = the month's expense shares «by sales» / «by orders» see a new statement at the nightly rebuild. On = they are rebuilt right after each statement event. */
  'expenses.rebuildOnStatement': false,
  /** The most (in the base currency) a rounding residue may be for the switch above to take it; a bigger one is never touched. */
  'ledger.roundingResidueMax': 0.00001,
  /** Ads (02 §5.8): the expense types of approved spend, of a test product's spend and of a top-up's commission; when the daily pull runs and how far back it reads. */
  'ads.expenseType': 'صرف إعلانات',
  'ads.testExpenseType': 'إعلانات منتجات تجريبية',
  'ads.commissionType': 'عمولة شحن الحسابات الإعلانية',
  'ads.pullAt': '07:00',
  'ads.pullDays': 7,
  'ads.pageSize': 200,
  /** Capital and profit (02 §7): when the nightly snapshot and proof run, and how many rows a drill-down opens before «أكتر». */
  'capital.snapshotAt': '23:30',
  'capital.drillTake': 60,
  'profit.listTake': 30,
  /** Analytics (02 §7, 04-ui): a figure on fewer orders than `minSample` says «عيّنة صغيرة»; the age buckets (days) of the stock tab; how many rows a table shows first. */
  'analytics.minSample': 30,
  'analytics.agingBuckets': '30,60,90',
  'analytics.topRows': 25,
  /** The doors other systems read (S18): the age edges (days) of what is owed to us; the page size of a list door; the address the ERP is reached at, so a link in an answer opens the right page (empty = a path only). */
  'doors.receivableBuckets': '7,14',
  'doors.pageSize': 100,
  'app.publicUrl': '',
  /** The task system (S18). Each client is a switch, off until the owner turns it on: tasks for the keeper, cards into a topic, approved money requests as drafts, the restock date to the order system.
   *  `boards` = {warehouseId: boardId} (key `default` for what belongs to no warehouse); `boxWallets` = lines «الصندوق = المحفظة»; a count task opens per warehouse every `countEveryDays`; a restock date is the day an order opens + `leadDays`. */
  'workspace.tasksOn': false,
  'workspace.cardsOn': false,
  'workspace.approvalsOn': false,
  'workspace.boards': '{}',
  'workspace.cardsTopic': '',
  'workspace.boxWallets': '',
  'workspace.countEveryDays': 14,
  'restock.on': false,
  'restock.leadDays': 3,
  /** The assistant (S19). The red switch stops every execution while proposals keep arriving; a question, a step count and an answer are bounded; the version header of the provider's API is the owner's to change when its documentation changes. */
  'ai.executionStopped': false,
  'ai.maxSteps': 6,
  'ai.maxAnswerTokens': 1024,
  'ai.maxQuestionChars': 600,
  'ai.timeoutSeconds': 60,
  'ai.anthropicVersion': '2026-10-21',
  /** The expense types of the order system's payouts (a role, never a person). */
  'payout.type.commission': 'عمولات موظفين',
  'payout.type.payslip': 'رواتب',
  'counts.numberPrefix': 'C-',
  'counts.pageSize': 40,
  'counts.damageReason': 'فرق جرد',
  'assembly.pageSize': 40,
} as const;

export type SettingKey = keyof typeof SETTING_DEFAULTS;

export async function getSetting<K extends SettingKey>(client: Client, key: K): Promise<(typeof SETTING_DEFAULTS)[K]> {
  const row = await client.setting.findUnique({ where: { key } });
  const fallback = SETTING_DEFAULTS[key];
  if (!row) return fallback;
  return (typeof row.value === typeof fallback ? row.value : fallback) as (typeof SETTING_DEFAULTS)[K];
}

export async function setSetting(client: Client, key: SettingKey, value: number | string | boolean, userId: string | null): Promise<void> {
  const before = await client.setting.findUnique({ where: { key } });
  await client.setting.upsert({ where: { key }, create: { key, value }, update: { value } });
  await audit(client, { userId, action: 'setting.set', entity: 'Setting', entityId: key, before: before?.value, after: value });
}

/* ── sealed secrets: write-only ── */

export interface SecretStatus {
  key: string;
  isSet: boolean;
  /** The last four characters, or null when nothing is stored. */
  hint: string | null;
}

export async function putSecret(client: Client, key: string, plain: string, userId: string | null): Promise<void> {
  const sealed = seal(plain);
  const hint = hintOf(plain);
  await client.secret.upsert({
    where: { key },
    create: { key, sealed, hint, updatedById: userId },
    update: { sealed, hint, updatedById: userId },
  });
  // The audit row names the key and the hint — never the value.
  await audit(client, { userId, action: 'secret.put', entity: 'Secret', entityId: key, after: { hintLast4: hint } });
}

export async function secretStatus(client: Client, key: string): Promise<SecretStatus> {
  const row = await client.secret.findUnique({ where: { key }, select: { hint: true } });
  return { key, isSet: !!row, hint: row?.hint ?? null };
}

export async function listSecretStatuses(client: Client): Promise<SecretStatus[]> {
  const rows = await client.secret.findMany({ select: { key: true, hint: true }, orderBy: { key: 'asc' } });
  return rows.map((r) => ({ key: r.key, isSet: true, hint: r.hint }));
}

/** Server-side use only (calling the system the key belongs to). Never put the result in a response. */
export async function readSecret(client: Client, key: string): Promise<string | null> {
  const row = await client.secret.findUnique({ where: { key }, select: { sealed: true } });
  return row ? unseal(row.sealed) : null;
}
