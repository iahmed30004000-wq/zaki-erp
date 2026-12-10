-- Rollback of 0017_capital (run by hand; never in CI).
DROP TABLE IF EXISTS "integrity_check";
DROP TABLE IF EXISTS "capital_snapshot";
DROP FUNCTION IF EXISTS capital_snapshot_is_final();
ALTER TABLE "order_ref" DROP COLUMN IF EXISTS "total", DROP COLUMN IF EXISTS "deliveryFee", DROP COLUMN IF EXISTS "currencyCode", DROP COLUMN IF EXISTS "countryId";
