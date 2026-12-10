-- Rolls back 0012_damage. The seeded reasons go with their table; the expense type «عيّنات وهدايا» stays if an expense already used it.
DROP TRIGGER IF EXISTS receivable_write_once ON "receivable";
DROP TRIGGER IF EXISTS damage_lot_append_only ON "damage_lot";
DROP TRIGGER IF EXISTS damage_order_write_once ON "damage_order";
DROP FUNCTION IF EXISTS receivable_is_write_once();
DROP FUNCTION IF EXISTS damage_order_is_write_once();
DROP TABLE IF EXISTS "receivable";
DROP TABLE IF EXISTS "damage_lot";
DROP TABLE IF EXISTS "damage_order";
DROP TABLE IF EXISTS "damage_reason";
DROP SEQUENCE IF EXISTS receivable_number_seq;
DROP SEQUENCE IF EXISTS damage_number_seq;
DELETE FROM "expense_type" WHERE "name" = 'عيّنات وهدايا' AND NOT EXISTS (SELECT 1 FROM "expense" e WHERE e."expenseTypeId" = "expense_type"."id");
DELETE FROM "_prisma_migrations" WHERE migration_name = '0012_damage';
