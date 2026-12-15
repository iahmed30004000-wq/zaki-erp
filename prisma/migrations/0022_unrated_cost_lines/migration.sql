-- Fix 1b (15/12): a batch cost line written in a currency with no rate yet keeps its own-currency amount and has NO rate and NO base figure until a rate is typed
-- (the same «unrated» idea as journal_line, migration 0021). Additive: two NOT NULL constraints are dropped, nothing is deleted or rewritten, every existing row stays rated.
-- The figures travel together: `rate` and `amountBase` are both there or both NULL, and a commission has its base figure exactly when the line is rated.
ALTER TABLE "batch_cost_line" ALTER COLUMN "rate" DROP NOT NULL;
ALTER TABLE "batch_cost_line" ALTER COLUMN "amountBase" DROP NOT NULL;
ALTER TABLE "batch_cost_line" ADD CONSTRAINT "batch_cost_line_rated_together" CHECK (("rate" IS NULL) = ("amountBase" IS NULL));
-- NOT VALID: the rule binds every NEW row; the rows already there are not scanned (they were all written rated, by the same writer).
ALTER TABLE "batch_cost_line" ADD CONSTRAINT "batch_cost_line_commission_rated" CHECK ("commissionAmount" IS NULL OR ("commissionBase" IS NULL) = ("amountBase" IS NULL)) NOT VALID;

-- The cost line stays written-once, with ONE exception: an unrated line may be RATED once (Fix 1e) — the rate must be positive, the figures must be exactly
-- round(amount × rate, 6) (the commission likewise), and nothing else on the row changes. Any other update, and every delete, is refused as before.
CREATE OR REPLACE FUNCTION batch_cost_line_guard() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'UPDATE'
     AND OLD."rate" IS NULL AND OLD."amountBase" IS NULL
     AND NEW."rate" IS NOT NULL AND NEW."rate" > 0
     AND NEW."amountBase" = round(NEW."amount" * NEW."rate", 6)
     AND (NEW."commissionAmount" IS NULL OR NEW."commissionBase" = round(NEW."commissionAmount" * NEW."rate", 6))
     AND (to_jsonb(NEW) - 'rate' - 'amountBase' - 'commissionBase') = (to_jsonb(OLD) - 'rate' - 'amountBase' - 'commissionBase')
     AND (NEW."commissionAmount" IS NOT NULL OR NEW."commissionBase" IS NULL) THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION '% rows are written once: add a reversing row instead (an unrated line may only be rated once)', TG_TABLE_NAME;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS batch_cost_line_append_only ON "batch_cost_line";
CREATE TRIGGER batch_cost_line_append_only BEFORE UPDATE OR DELETE ON "batch_cost_line" FOR EACH ROW EXECUTE FUNCTION batch_cost_line_guard();
