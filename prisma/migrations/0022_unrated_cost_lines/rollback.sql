-- Rollback of 0022_unrated_cost_lines (run by hand; never in CI). REFUSES while any cost line is still unrated: rate it first — nothing is deleted or invented here.
BEGIN;
LOCK TABLE "batch_cost_line" IN ACCESS EXCLUSIVE MODE;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM "batch_cost_line" WHERE "amountBase" IS NULL OR "rate" IS NULL) THEN
    RAISE EXCEPTION 'rollback refused: some batch cost lines are still unrated';
  END IF;
END $$;

ALTER TABLE "batch_cost_line" DROP CONSTRAINT "batch_cost_line_rated_together";
ALTER TABLE "batch_cost_line" ALTER COLUMN "amountBase" SET NOT NULL;
ALTER TABLE "batch_cost_line" ALTER COLUMN "rate" SET NOT NULL;
COMMIT;
