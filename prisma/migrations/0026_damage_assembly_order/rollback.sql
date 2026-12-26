-- Rollback of 0026. First the trigger function of 0012, as it was, then the index and the column.
CREATE OR REPLACE FUNCTION damage_order_is_write_once() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'a damage order is never deleted: reject it';
  END IF;
  IF NEW."number" IS DISTINCT FROM OLD."number" OR NEW."targetKind" IS DISTINCT FROM OLD."targetKind" OR NEW."warehouseId" IS DISTINCT FROM OLD."warehouseId"
     OR NEW."itemId" IS DISTINCT FROM OLD."itemId" OR NEW."itemVariantId" IS DISTINCT FROM OLD."itemVariantId" OR NEW."batchId" IS DISTINCT FROM OLD."batchId"
     OR NEW."componentItemId" IS DISTINCT FROM OLD."componentItemId" OR NEW."transferLineId" IS DISTINCT FROM OLD."transferLineId" OR NEW."qty" IS DISTINCT FROM OLD."qty"
     OR NEW."reasonId" IS DISTINCT FROM OLD."reasonId" OR NEW."requestedById" IS DISTINCT FROM OLD."requestedById" OR NEW."requestedAt" IS DISTINCT FROM OLD."requestedAt" THEN
    RAISE EXCEPTION 'what a damage order asked for is written once';
  END IF;
  IF OLD."status" <> 'PENDING' THEN
    RAISE EXCEPTION 'a decided damage order does not change';
  END IF;
  IF NEW."status" = 'APPROVED' AND NEW."decidedById" IS NOT DISTINCT FROM NEW."requestedById" THEN
    RAISE EXCEPTION 'the person who asked cannot approve: two hands (they may withdraw it)';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
DROP INDEX IF EXISTS "damage_order_assemblyOrderId_idx";
ALTER TABLE "damage_order" DROP COLUMN IF EXISTS "assemblyOrderId";
