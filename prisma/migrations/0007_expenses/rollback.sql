-- Undo 0007_expenses. Nothing outside these tables references them.
DROP TABLE IF EXISTS "expense_allocation";
DROP TABLE IF EXISTS "expense";
DROP TABLE IF EXISTS "store_warehouse_link";
DROP FUNCTION IF EXISTS expense_is_write_once();
