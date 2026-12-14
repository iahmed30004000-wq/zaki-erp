-- 0021_unrated_lines (Fix 1a, 14/12): a ledger line may be written WITHOUT an exchange rate — «unrated» — so a movement in a country's own currency saves
-- without a rate; its base figure is filled in ONCE when the rate is typed. Additive: nothing existing changes (every row written so far has both figures).
--
--   1. `rate` and `amountBase` of `journal_line` may be NULL — both or neither (CHECK).
--   2. The balance rule at commit: an entry with an unrated line balances PER CURRENCY (Σ amount of each currency = 0); an entry with none balances in the
--      base currency exactly as before.
--   3. Append-only keeps its one exception: an unrated line may get its rate and base figure ONCE (NULL → a value, nothing else changing); every other
--      update and every delete is still refused.
--   4. The balance check also runs on that update (its own trigger, only when an unrated line is rated), so a rating that would unbalance an entry is refused at commit.

ALTER TABLE "journal_line" ALTER COLUMN "rate" DROP NOT NULL;
ALTER TABLE "journal_line" ALTER COLUMN "amountBase" DROP NOT NULL;
ALTER TABLE "journal_line" ADD CONSTRAINT "journal_line_rated_together" CHECK (("rate" IS NULL) = ("amountBase" IS NULL));

CREATE OR REPLACE FUNCTION journal_entry_must_balance() RETURNS trigger AS $$
DECLARE total NUMERIC;
DECLARE has_unrated BOOLEAN;
DECLARE off_currency TEXT;
BEGIN
  -- one pass over the entry's lines (they are read through the index on "entryId")
  SELECT COALESCE(bool_or("amountBase" IS NULL), false), COALESCE(SUM("amountBase"), 0) INTO has_unrated, total FROM "journal_line" WHERE "entryId" = NEW."entryId";
  IF has_unrated THEN
    SELECT "currencyCode" INTO off_currency FROM "journal_line" WHERE "entryId" = NEW."entryId" GROUP BY "currencyCode" HAVING SUM("amount") <> 0 LIMIT 1;
    IF off_currency IS NOT NULL THEN
      RAISE EXCEPTION 'journal entry % does not balance in %: it has an unrated line, so every currency must add up to zero by itself', NEW."entryId", off_currency;
    END IF;
  ELSIF total <> 0 THEN
    RAISE EXCEPTION 'journal entry % does not balance (sum of base amounts = %)', NEW."entryId", total;
  END IF;
  RETURN NULL;
END;
$$ LANGUAGE plpgsql;

CREATE OR REPLACE FUNCTION journal_line_guard() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'UPDATE'
     AND OLD."rate" IS NULL AND OLD."amountBase" IS NULL
     AND NEW."rate" IS NOT NULL AND NEW."amountBase" IS NOT NULL AND NEW."rate" > 0
     AND (to_jsonb(NEW) - 'rate' - 'amountBase') = (to_jsonb(OLD) - 'rate' - 'amountBase') THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION '% is append-only: post a reversing entry instead (an unrated line may only be rated once)', TG_TABLE_NAME;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS journal_line_no_change ON "journal_line";
CREATE TRIGGER journal_line_no_change BEFORE UPDATE OR DELETE ON "journal_line"
  FOR EACH ROW EXECUTE FUNCTION journal_line_guard();

DROP TRIGGER IF EXISTS journal_line_balanced ON "journal_line";
CREATE CONSTRAINT TRIGGER journal_line_balanced AFTER INSERT ON "journal_line"
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION journal_entry_must_balance();
-- the only update the guard allows is the rating of an unrated line: only that update is checked (a rating that would unbalance its entry is refused at commit)
CREATE CONSTRAINT TRIGGER journal_line_balanced_on_rating AFTER UPDATE ON "journal_line"
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW WHEN (OLD."amountBase" IS NULL) EXECUTE FUNCTION journal_entry_must_balance();
