-- 0024_rated_at (Fix 1c, 15/12): WHEN an unrated ledger line was rated. A saved capital snapshot is true «as of its night»: a line rated after that night was NULL then, so the proof
-- (`checkIntegrity`) must leave it out when it recomputes that night — otherwise rating a line (the owner types a rate later) would turn an old night red (SNAPSHOT_CHANGED).
-- Additive: one NULLABLE column (NULL = never waited, or rated before this migration — every row there is). The stamp is written by the guard itself, in the one update it allows
-- (NULL rate → rated), with the database's clock; nobody can write it by hand, because every other change of that row is refused.
ALTER TABLE "journal_line" ADD COLUMN "ratedAt" TIMESTAMPTZ;

CREATE OR REPLACE FUNCTION journal_line_guard() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'UPDATE'
     AND OLD."rate" IS NULL AND OLD."amountBase" IS NULL AND OLD."ratedAt" IS NULL
     AND NEW."rate" IS NOT NULL AND NEW."amountBase" IS NOT NULL AND NEW."rate" > 0
     AND NEW."amountBase" = round(NEW."amount" * NEW."rate", 6)
     AND (to_jsonb(NEW) - 'rate' - 'amountBase' - 'ratedAt') = (to_jsonb(OLD) - 'rate' - 'amountBase' - 'ratedAt') THEN
    NEW."ratedAt" := clock_timestamp();
    RETURN NEW;
  END IF;
  RAISE EXCEPTION '% is append-only: post a reversing entry instead (an unrated line may only be rated once)', TG_TABLE_NAME;
END;
$$ LANGUAGE plpgsql;

-- The stamp is born only through the guard above: a line INSERTED with a stamp (to slip a balanced pair into an old entry and have the proof skip it) is refused.
CREATE OR REPLACE FUNCTION journal_line_no_stamp_on_insert() RETURNS trigger AS $$
BEGIN
  IF NEW."ratedAt" IS NOT NULL THEN
    RAISE EXCEPTION 'journal_line.ratedAt is written by the database when an unrated line is rated, never on insert';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER journal_line_no_stamp BEFORE INSERT ON "journal_line" FOR EACH ROW EXECUTE FUNCTION journal_line_no_stamp_on_insert();
