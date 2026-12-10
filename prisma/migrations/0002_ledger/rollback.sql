-- Rollback of 0002_ledger. Only valid while the ledger holds no real data (the ledger is append-only: on a live ledger, never roll back).
DROP TRIGGER IF EXISTS journal_line_balanced ON "journal_line";
DROP TRIGGER IF EXISTS journal_line_no_change ON "journal_line";
DROP TRIGGER IF EXISTS journal_entry_no_change ON "journal_entry";
DROP FUNCTION IF EXISTS journal_entry_must_balance();
DROP FUNCTION IF EXISTS journal_append_only();
DROP TABLE IF EXISTS "exchange_rate", "journal_line", "journal_entry" CASCADE;
