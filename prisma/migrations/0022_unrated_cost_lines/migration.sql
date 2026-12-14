-- Fix 1b (15/12): a batch cost line written in a currency with no rate yet keeps its own-currency amount and has NO rate and NO base figure until a rate is typed
-- (the same «unrated» idea as journal_line, migration 0021). Additive: two NOT NULL constraints are dropped, nothing is deleted or rewritten, every existing row stays rated.
-- The two figures travel together: either both are there or both are NULL. They are filled ONCE, by the rating pass (Fix 1e), never edited after.
ALTER TABLE "batch_cost_line" ALTER COLUMN "rate" DROP NOT NULL;
ALTER TABLE "batch_cost_line" ALTER COLUMN "amountBase" DROP NOT NULL;
ALTER TABLE "batch_cost_line" ADD CONSTRAINT "batch_cost_line_rated_together" CHECK (("rate" IS NULL) = ("amountBase" IS NULL));
