-- Rollback of 0003_registry. Only valid while nothing refers to these lists (S02 ships before any batch, item or wallet does).
DROP TABLE IF EXISTS "expense_type", "cost_type", "supplier", "category", "unit", "warehouse", "country" CASCADE;
