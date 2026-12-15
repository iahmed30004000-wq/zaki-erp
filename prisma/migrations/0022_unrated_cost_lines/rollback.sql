-- Rollback of 0022_unrated_cost_lines (run by hand; never in CI). REFUSES while any cost line is still unrated: rate it first — nothing is deleted or invented here.
-- (It is usable only before the first unrated receipt exists, or after every one has been rated.)
BEGIN;
LOCK TABLE "batch_cost_line" IN ACCESS EXCLUSIVE MODE;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM "batch_cost_line" WHERE "amountBase" IS NULL OR "rate" IS NULL) THEN
    RAISE EXCEPTION 'rollback refused: some batch cost lines are still unrated';
  END IF;
END $$;

DROP TRIGGER IF EXISTS batch_cost_line_append_only ON "batch_cost_line";
CREATE TRIGGER batch_cost_line_append_only BEFORE UPDATE OR DELETE ON "batch_cost_line" FOR EACH ROW EXECUTE FUNCTION stock_row_is_append_only();
DROP FUNCTION IF EXISTS batch_cost_line_guard();
ALTER TABLE "batch_cost_line" DROP CONSTRAINT "batch_cost_line_commission_rated";
ALTER TABLE "batch_cost_line" DROP CONSTRAINT "batch_cost_line_rated_together";
ALTER TABLE "batch_cost_line" ALTER COLUMN "amountBase" SET NOT NULL;
ALTER TABLE "batch_cost_line" ALTER COLUMN "rate" SET NOT NULL;
COMMIT;
