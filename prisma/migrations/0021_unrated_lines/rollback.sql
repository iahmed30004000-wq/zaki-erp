-- Rollback of 0021_unrated_lines (run by hand; never in CI). REFUSES while any line is still unrated: rate them first (or reverse their entries) — nothing is deleted or invented here.
BEGIN;
LOCK TABLE "journal_line" IN ACCESS EXCLUSIVE MODE;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM "journal_line" WHERE "amountBase" IS NULL OR "rate" IS NULL) THEN
    RAISE EXCEPTION 'rollback refused: some journal lines are still unrated';
  END IF;
END $$;

DROP TRIGGER IF EXISTS journal_line_balanced ON "journal_line";
DROP TRIGGER IF EXISTS journal_line_balanced_on_rating ON "journal_line";
DROP TRIGGER IF EXISTS journal_line_no_change ON "journal_line";

CREATE OR REPLACE FUNCTION journal_entry_must_balance() RETURNS trigger AS $$
DECLARE total NUMERIC;
BEGIN
  SELECT COALESCE(SUM("amountBase"), 0) INTO total FROM "journal_line" WHERE "entryId" = NEW."entryId";
  IF total <> 0 THEN
    RAISE EXCEPTION 'journal entry % does not balance (sum of base amounts = %)', NEW."entryId", total;
  END IF;
  RETURN NULL;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER journal_line_no_change BEFORE UPDATE OR DELETE ON "journal_line"
  FOR EACH ROW EXECUTE FUNCTION journal_append_only();
CREATE CONSTRAINT TRIGGER journal_line_balanced AFTER INSERT ON "journal_line"
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION journal_entry_must_balance();

DROP FUNCTION IF EXISTS journal_line_guard();
ALTER TABLE "journal_line" DROP CONSTRAINT IF EXISTS "journal_line_rated_together";
ALTER TABLE "journal_line" ALTER COLUMN "amountBase" SET NOT NULL;
ALTER TABLE "journal_line" ALTER COLUMN "rate" SET NOT NULL;

COMMIT;
