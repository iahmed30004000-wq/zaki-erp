-- Rolls back 0013_counts. The reason «فرق جرد» is removed only if no damage order used it.
DROP TRIGGER IF EXISTS count_line_write_once ON "count_line";
DROP TRIGGER IF EXISTS count_sheet_write_once ON "count_sheet";
DROP FUNCTION IF EXISTS count_line_is_write_once();
DROP FUNCTION IF EXISTS count_sheet_is_write_once();
DROP TABLE IF EXISTS "recon_diff";
DROP TABLE IF EXISTS "recon_run";
DROP TABLE IF EXISTS "count_line";
DROP TABLE IF EXISTS "count_sheet";
DROP SEQUENCE IF EXISTS count_number_seq;
DELETE FROM "damage_reason" WHERE "name" = 'فرق جرد' AND NOT EXISTS (SELECT 1 FROM "damage_order" o WHERE o."reasonId" = "damage_reason"."id");
DELETE FROM "_prisma_migrations" WHERE migration_name = '0013_counts';
