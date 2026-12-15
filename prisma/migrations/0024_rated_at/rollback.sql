-- Rollback of 0024_rated_at (run by hand; never in CI). REFUSES while any line carries a rating stamp: dropping them would make an old snapshot read as changed.
BEGIN;
LOCK TABLE "journal_line" IN ACCESS EXCLUSIVE MODE;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM "journal_line" WHERE "ratedAt" IS NOT NULL) THEN
    RAISE EXCEPTION 'some lines carry a rating stamp (ratedAt): rolling back would make saved snapshots read as changed';
  END IF;
END $$;
CREATE OR REPLACE FUNCTION journal_line_guard() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'UPDATE'
     AND OLD."rate" IS NULL AND OLD."amountBase" IS NULL
     AND NEW."rate" IS NOT NULL AND NEW."amountBase" IS NOT NULL AND NEW."rate" > 0
     AND NEW."amountBase" = round(NEW."amount" * NEW."rate", 6)
     AND (to_jsonb(NEW) - 'rate' - 'amountBase') = (to_jsonb(OLD) - 'rate' - 'amountBase') THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION '% is append-only: post a reversing entry instead (an unrated line may only be rated once)', TG_TABLE_NAME;
END;
$$ LANGUAGE plpgsql;
DROP TRIGGER IF EXISTS journal_line_no_stamp ON "journal_line";
DROP FUNCTION IF EXISTS journal_line_no_stamp_on_insert();
ALTER TABLE "journal_line" DROP COLUMN "ratedAt";
COMMIT;
