-- Rollback of 0018_workspace (run by hand; never in CI).
DROP TABLE IF EXISTS "restock_mark";
DROP TABLE IF EXISTS "item_alert";
DROP TABLE IF EXISTS "expense_draft";
