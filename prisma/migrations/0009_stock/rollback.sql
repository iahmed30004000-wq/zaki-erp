-- Undo 0009_stock. Nothing outside these tables references them. The seeded expense type is removed only if nothing uses it.
DROP TABLE IF EXISTS "proof_file";
DROP TABLE IF EXISTS "counter_mirror";
DROP TABLE IF EXISTS "stock_move";
DROP TABLE IF EXISTS "batch_price_correction";
DROP TABLE IF EXISTS "batch_cost_line";
DROP TABLE IF EXISTS "batch_variant_qty";
DROP TABLE IF EXISTS "batch";
DROP SEQUENCE IF EXISTS "batch_number_seq";
DROP FUNCTION IF EXISTS batch_receipt_is_write_once();
DROP FUNCTION IF EXISTS batch_variant_is_write_once();
DROP FUNCTION IF EXISTS stock_row_is_append_only();
DELETE FROM "expense_type" WHERE "name" = 'فرق أسعار الدفعات' AND NOT EXISTS (SELECT 1 FROM "journal_line" WHERE "expenseTypeId" = "expense_type"."id");
