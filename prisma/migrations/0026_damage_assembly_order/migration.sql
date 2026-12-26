-- 0026_damage_assembly_order (26/12, decision 1 of the owner, approved in writing): a damage order may name the OPEN assembly order whose component broke
-- (target ORDER_COMPONENT). Only that component is written off, at its own batch's cost, out of the order's WIP; a new pull replaces it.
-- Additive: one nullable column and one index, no row touched.
ALTER TABLE "damage_order" ADD COLUMN IF NOT EXISTS "assemblyOrderId" TEXT;
CREATE INDEX IF NOT EXISTS "damage_order_assemblyOrderId_idx" ON "damage_order" ("assemblyOrderId");
-- The new column is part of what was asked for: written once, like the rest (the trigger of 0012, with one more column).
CREATE OR REPLACE FUNCTION damage_order_is_write_once() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'a damage order is never deleted: reject it';
  END IF;
  IF NEW."number" IS DISTINCT FROM OLD."number" OR NEW."targetKind" IS DISTINCT FROM OLD."targetKind" OR NEW."warehouseId" IS DISTINCT FROM OLD."warehouseId"
     OR NEW."itemId" IS DISTINCT FROM OLD."itemId" OR NEW."itemVariantId" IS DISTINCT FROM OLD."itemVariantId" OR NEW."batchId" IS DISTINCT FROM OLD."batchId"
     OR NEW."componentItemId" IS DISTINCT FROM OLD."componentItemId" OR NEW."transferLineId" IS DISTINCT FROM OLD."transferLineId" OR NEW."assemblyOrderId" IS DISTINCT FROM OLD."assemblyOrderId" OR NEW."qty" IS DISTINCT FROM OLD."qty"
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
