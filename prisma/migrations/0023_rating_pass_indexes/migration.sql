-- 0023_rating_pass_indexes (Fix 1e, 15/12): the rating pass looks for what still waits for a rate — lines with no base figure, and the cost rows of the entries it rated.
-- Additive: two indexes, no column, no data touched. The first is partial (only the lines that still wait), so it stays tiny however big the ledger grows.
CREATE INDEX IF NOT EXISTS "journal_line_unrated_idx" ON "journal_line" ("entryId") WHERE "amountBase" IS NULL;
CREATE INDEX IF NOT EXISTS "batch_cost_line_journalEntryId_idx" ON "batch_cost_line" ("journalEntryId");
