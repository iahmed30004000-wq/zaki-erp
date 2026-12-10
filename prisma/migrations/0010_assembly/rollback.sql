-- Rolls back 0010_assembly: drops what it created. Run only on a database where no order exists, or after exporting them.
DROP TABLE IF EXISTS "batch_component";
DROP TABLE IF EXISTS "assembly_reprice";
DROP TABLE IF EXISTS "assembly_cost";
DROP TABLE IF EXISTS "assembly_pull";
DROP TABLE IF EXISTS "assembly_order";
DROP SEQUENCE IF EXISTS "assembly_number_seq";
DROP FUNCTION IF EXISTS assembly_order_is_write_once();
DROP FUNCTION IF EXISTS assembly_row_is_append_only();
DROP INDEX IF EXISTS "journal_line_assemblyOrderId_account_idx";
ALTER TABLE "journal_line" DROP COLUMN IF EXISTS "assemblyOrderId";
