-- Rollback of 0019_ai (run by hand; never in CI).
DROP TABLE IF EXISTS "purchase_draft";
DROP TABLE IF EXISTS "proposal";
DROP TABLE IF EXISTS "ai_usage";
DROP TABLE IF EXISTS "ai_provider";
