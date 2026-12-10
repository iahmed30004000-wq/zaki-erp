-- Rolls back 0011_transfers (nothing else depends on it).
DROP TRIGGER IF EXISTS transfer_cost_append_only ON "transfer_cost";
DROP TRIGGER IF EXISTS transfer_lot_write_once ON "transfer_lot";
DROP TRIGGER IF EXISTS transfer_line_write_once ON "transfer_line";
DROP TRIGGER IF EXISTS transfer_write_once ON "transfer";
DROP FUNCTION IF EXISTS transfer_line_is_write_once();
DROP FUNCTION IF EXISTS transfer_is_write_once();
DROP TABLE IF EXISTS "transfer_cost";
DROP TABLE IF EXISTS "transfer_lot";
DROP TABLE IF EXISTS "transfer_line";
DROP TABLE IF EXISTS "transfer";
DROP SEQUENCE IF EXISTS transfer_number_seq;
DROP INDEX IF EXISTS "journal_line_transferId_account_idx";
ALTER TABLE "journal_line" DROP COLUMN IF EXISTS "transferId";
DELETE FROM "_prisma_migrations" WHERE migration_name = '0011_transfers';
