-- Rollback of 0005_items. Only valid while nothing refers to these tables (S04 ships before batches, links to stock or assembly do).
DROP TABLE IF EXISTS "recipe_line", "recipe_version", "recipe", "component_use", "variant_link", "product_link", "item_unit", "item_variant", "item" CASCADE;
DROP FUNCTION IF EXISTS recipe_is_write_once() CASCADE;
