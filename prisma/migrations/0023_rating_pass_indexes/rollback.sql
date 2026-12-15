-- Rollback of 0023_rating_pass_indexes (run by hand; never in CI). Only drops the two indexes; nothing else changes.
DROP INDEX IF EXISTS "journal_line_unrated_idx";
DROP INDEX IF EXISTS "batch_cost_line_journalEntryId_idx";
