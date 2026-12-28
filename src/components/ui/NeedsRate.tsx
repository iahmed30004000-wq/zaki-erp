import Link from 'next/link';
import { currentUser } from '@/core/auth/guard';
import { NEEDS_RATE_FIX, NEEDS_RATE_HREF, type UnratedNote, needsRateSentence } from '@/core/ledger/unrated';

/**
 * Fix 1d — a total that left out lines with no exchange rate says so: ⚠️ what is missing, 🔧 where to fix it. Shown only when something was left out,
 * so a screen with every line rated is exactly as before. A server component: the link to «أسعار الصرف» is drawn only for someone who may open that page
 * (`rates.view`); everybody else reads the sentence and the fix in words.
 */
export async function NeedsRate({ note, inAlert = false }: { note: UnratedNote | null | undefined; inAlert?: boolean }) {
  if (!note || note.lines === 0) return null;
  const canOpen = (await currentUser())?.permissions.has('rates.view') ?? false;
  // inside an alert card the card already speaks (role="alert"): no second announcement
  return (
    <div className="needs-rate" role={inAlert ? undefined : 'status'}>
      <p>⚠️ {needsRateSentence(note)}</p>
      <p>
        🔧 {canOpen ? <Link href={NEEDS_RATE_HREF}>{NEEDS_RATE_FIX}</Link> : `${NEEDS_RATE_FIX} (من «أسعار الصرف» — اطلبها ممّن عنده الصلاحية)`}
      </p>
    </div>
  );
}
