import Link from 'next/link';
import { NEEDS_RATE_FIX, NEEDS_RATE_HREF, type UnratedNote, needsRateSentence } from '@/core/ledger/unrated';

/**
 * Fix 1d — a total that left out lines with no exchange rate says so: ⚠️ what is missing, 🔧 where to fix it. Shown only when something was left out,
 * so a screen with every line rated is exactly as before. Plain server markup; no tap needed to read it.
 */
export function NeedsRate({ note }: { note: UnratedNote | null | undefined }) {
  if (!note || note.lines === 0) return null;
  return (
    <div className="needs-rate" role="status">
      <p>⚠️ {needsRateSentence(note)}</p>
      <p>
        🔧 <Link href={NEEDS_RATE_HREF}>{NEEDS_RATE_FIX}</Link>
      </p>
    </div>
  );
}
