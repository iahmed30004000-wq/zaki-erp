-- Rollback of 0015_statements (run by hand; never in CI).
DROP TABLE IF EXISTS "statement_receipt";
DROP TABLE IF EXISTS "statement_share";
DROP TABLE IF EXISTS "statement_order";
DROP TABLE IF EXISTS "statement_posting";
DELETE FROM "expense_type" WHERE "name" = 'فرق تحصيل' AND NOT EXISTS (SELECT 1 FROM "expense" e WHERE e."expenseTypeId" = "expense_type"."id");

CREATE OR REPLACE FUNCTION receivable_is_write_once() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'a receivable is never deleted';
  END IF;
  IF NEW."number" IS DISTINCT FROM OLD."number" OR NEW."kind" IS DISTINCT FROM OLD."kind" OR NEW."debtorKind" IS DISTINCT FROM OLD."debtorKind"
     OR NEW."debtorRef" IS DISTINCT FROM OLD."debtorRef" OR NEW."currencyCode" IS DISTINCT FROM OLD."currencyCode" OR NEW."amount" IS DISTINCT FROM OLD."amount"
     OR NEW."amountBase" IS DISTINCT FROM OLD."amountBase" OR NEW."docType" IS DISTINCT FROM OLD."docType" OR NEW."docId" IS DISTINCT FROM OLD."docId"
     OR NEW."openedOn" IS DISTINCT FROM OLD."openedOn" THEN
    RAISE EXCEPTION 'what is owed is written once';
  END IF;
  IF OLD."status" <> 'OPEN' THEN
    RAISE EXCEPTION 'a settled receivable does not change';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
