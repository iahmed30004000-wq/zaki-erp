-- Rolls back 0014_orders. Drops only what 0014 made.
DROP TABLE IF EXISTS "counter_wait";
DROP TABLE IF EXISTS "ship_lot";
DROP TABLE IF EXISTS "order_line_ref";
DROP TABLE IF EXISTS "order_ref";
DELETE FROM "_prisma_migrations" WHERE migration_name = '0014_orders';
