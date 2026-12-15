/**
 * THE NIGHTLY SNAPSHOT AND THE PROOF THAT THE BOOKS CLOSE (02 §7, job `ledger-integrity`).
 *
 * A snapshot keeps the capital of one night (written once, never changed — the table refuses it). The proof is run after it and checks, in this order:
 *   1. the whole ledger adds up to exactly zero, and so does every single entry;
 *   2. the last snapshot is still true: the ledger lines posted up to the moment it was taken give the same capital it kept (nothing was rewritten);
 *   3. the identity for that night, from lines only —  capital = real profit − partner draws + injections − exchange gaps − opening counts …, i.e. the capital
 *      equals minus everything outside it. A failure is a RED alert (a row the home screen shows, an audit line), never a rounding note.
 * A later passing run clears the alert; the failed row stays as history.
 */
import type { Prisma, PrismaClient } from '@prisma/client';
import { audit } from '../audit/log';
import { ledgerIsBalanced } from '../ledger/balance';
import { unratedOf } from '../ledger/unrated';
import { type Dec, D, ZERO, fixed } from '../money/decimal';
import { dayToDate, todayOf } from '../rates/rates';
import { capitalOf } from './capital';

type Client = PrismaClient | Prisma.TransactionClient;
const num = (v: Prisma.Decimal | null | undefined): Dec => (v ? D(v) : ZERO);
const CAPITAL_ACCOUNTS = ['WALLET', 'STOCK_FINISHED', 'STOCK_MATERIALS', 'WIP', 'TRANSIT', 'RECEIVABLE_COURIER', 'RECEIVABLE_COMPENSATION'];

/**
 * Write tonight's snapshot (once per day). Returns the existing one when the day already has it.
 * It takes the rating pass's lock first (`try`, never waits inside the snapshot's own view): a pass in flight finishes before the night is read, and a later pass stamps its lines
 * after the night's moment — so «rated after the night» (`ratedAt`) is exactly what the night did not see. If a pass is running, it tries again shortly.
 */
export async function takeSnapshot(client: PrismaClient, day?: string, opts: { tries?: number; waitMs?: number } = {}) {
  const d = day ?? (await todayOf(client));
  const have = await client.capitalSnapshot.findUnique({ where: { day: dayToDate(d) } });
  if (have) return have;
  const tries = opts.tries ?? 20;
  for (let i = 0; i < tries; i++) {
    // One consistent look at the ledger, stamped with the database's own clock: the proof later reads «everything posted up to this stamp».
    const made = await client.$transaction(
      async (tx) => {
        const [{ ok }] = await tx.$queryRaw<{ ok: boolean }[]>`SELECT pg_try_advisory_xact_lock(hashtext('rating-pass')) AS ok`;
        if (!ok) return null;
        const [{ t }] = await tx.$queryRaw<{ t: Date }[]>`SELECT now() AS t`;
        const c = await capitalOf(tx, { day: d });
        return tx.capitalSnapshot.create({
          data: {
            day: dayToDate(d),
            capital: c.total,
            ledgerBase: c.ledgerTotal,
            rows: Object.fromEntries(c.rows.map((r) => [r.key, r.amount])),
            outside: { shippedOut: c.outside.shippedOut, deliveredNoStatement: c.outside.deliveredNoStatement },
            createdAt: t,
          },
        });
      },
      { isolationLevel: 'RepeatableRead' },
    );
    if (made) return made;
    await new Promise((r) => setTimeout(r, opts.waitMs ?? 250));
  }
  throw new Error('تسعير الحركات شغّال هلق — جرّب اللقطة بعد شوي');
}

/** The capital of about a month ago, to say how much it moved: the latest snapshot at least `days` old; null when there is none yet. */
export async function changeSince(client: Client, nowTotal: string, today: string, days: number): Promise<{ since: string; change: string } | null> {
  const limit = new Date(dayToDate(today).getTime() - days * 86_400_000);
  const old = await client.capitalSnapshot.findFirst({ where: { day: { lte: limit } }, orderBy: { day: 'desc' } });
  if (!old) return null;
  return { since: old.day.toISOString().slice(0, 10), change: fixed(D(nowTotal).minus(D(old.capital)), 3) };
}

export interface Problem {
  code: 'LEDGER_UNBALANCED' | 'ENTRY_UNBALANCED' | 'SNAPSHOT_CHANGED' | 'IDENTITY_BROKEN';
  message: string;
}

export interface Integrity {
  ok: boolean;
  problems: Problem[];
  figures: Record<string, string>;
}

/** The ledger as it stood when a snapshot was taken: entries dated up to its day and posted before it was written. */
const asOf = (day: Date, at: Date): Prisma.JournalLineWhereInput['entry'] => ({ occurredOn: { lte: day }, postedAt: { lte: at } });
/** Fix 1c: a line rated AFTER that night had no figure on it — leave it out, or rating a line later would turn an old night red (migration 0024 stamps `ratedAt`). */
const ratedBy = (at: Date): Prisma.JournalLineWhereInput => ({ OR: [{ ratedAt: null }, { ratedAt: { lte: at } }] });

export async function checkIntegrity(client: PrismaClient): Promise<Integrity> {
  const problems: Problem[] = [];
  const figures: Record<string, string> = {};

  const bal = await ledgerIsBalanced(client);
  figures.ledgerSum = bal.sumBase;
  if (!bal.ok) problems.push({ code: 'LEDGER_UNBALANCED', message: `مجموع القيود كلها ${bal.sumBase} وكان لازم يكون صفر.` });

  const bad = await client.$queryRaw<{ entryId: string }[]>`SELECT "entryId" FROM journal_line GROUP BY "entryId" HAVING SUM("amountBase") <> 0 LIMIT 5`;
  figures.unbalancedEntries = String(bad.length);
  if (bad.length > 0) problems.push({ code: 'ENTRY_UNBALANCED', message: `في ${bad.length} قيد مجموعه مش صفر.` });

  // Fix 1d: an entry holding an unrated line balances per currency (the base sums above skip its NULL lines, so they cannot judge it); the count is a figure, not a fault.
  const badRaw = await client.$queryRaw<{ entryId: string }[]>`SELECT "entryId" FROM journal_line WHERE "entryId" IN (SELECT "entryId" FROM journal_line WHERE "amountBase" IS NULL) GROUP BY "entryId", "currencyCode" HAVING SUM("amount") <> 0 LIMIT 5`;
  if (badRaw.length > 0) problems.push({ code: 'ENTRY_UNBALANCED', message: `في ${badRaw.length}${badRaw.length >= 5 ? ' قيود أو أكتر' : ' قيد'} فيه حركة بلا سعر صرف ومجموعه بالعملة الواحدة مش صفر.` });
  figures.unratedLines = String((await unratedOf(client, {}))?.lines ?? 0);

  const snap = await client.capitalSnapshot.findFirst({ orderBy: { day: 'desc' } });
  if (snap) {
    const entry = asOf(snap.day, snap.createdAt);
    const cap = num((await client.journalLine.aggregate({ where: { account: { in: CAPITAL_ACCOUNTS }, entry, ...ratedBy(snap.createdAt) }, _sum: { amountBase: true } }))._sum.amountBase);
    figures.snapshotDay = snap.day.toISOString().slice(0, 10);
    figures.snapshotLedger = fixed(D(snap.ledgerBase), 6);
    figures.recomputedLedger = fixed(cap, 6);
    if (!cap.equals(D(snap.ledgerBase))) problems.push({ code: 'SNAPSHOT_CHANGED', message: `رأس المال المحفوظ ليوم ${figures.snapshotDay} كان ${fixed(D(snap.ledgerBase), 3)} وهلق طلع ${fixed(cap, 3)}.` });

    // capital = − (everything that is not capital): the real profit, the exchange gaps and the owners' equity
    const sum = async (accounts: string[]) => num((await client.journalLine.aggregate({ where: { account: { in: accounts }, entry, ...ratedBy(snap.createdAt) }, _sum: { amountBase: true } }))._sum.amountBase);
    const result = (await sum(['INCOME_SALES', 'INCOME_OTHER', 'COGS', 'EXPENSE', 'LOSS_DAMAGE', 'SHIPPED_OUT'])).negated();
    const fx = await sum(['FX_DIFF']);
    const equity = await sum(['EQUITY_OPENING', 'EQUITY_PARTNER']);
    const rhs = result.minus(fx).minus(equity);
    figures.identityRight = fixed(rhs, 6);
    if (!rhs.equals(cap)) problems.push({ code: 'IDENTITY_BROKEN', message: `رأس المال ${fixed(cap, 3)} مش ساوي الربح الحقيقي − فرق الصرف − حركات الملّاك (${fixed(rhs, 3)}).` });
  }
  return { ok: problems.length === 0, problems, figures };
}

/** Run the proof and keep its row; a failure also writes the audit line. */
export async function runIntegrity(client: PrismaClient, day?: string): Promise<Integrity & { id: string }> {
  const d = day ?? (await todayOf(client));
  const r = await checkIntegrity(client);
  const row = await client.integrityCheck.create({ data: { day: dayToDate(d), ok: r.ok, problems: r.problems as unknown as Prisma.InputJsonValue, figures: r.figures } });
  if (!r.ok) await audit(client, { action: 'integrity.failed', entity: 'IntegrityCheck', entityId: row.id, after: { problems: r.problems } });
  return { ...r, id: row.id };
}

/** The red alert of the home screen: the latest run, when it failed. */
export async function openAlert(client: Client): Promise<{ day: string; problems: Problem[] } | null> {
  const last = await client.integrityCheck.findFirst({ orderBy: [{ day: 'desc' }, { createdAt: 'desc' }] });
  if (!last || last.ok) return null;
  return { day: last.day.toISOString().slice(0, 10), problems: last.problems as unknown as Problem[] };
}
