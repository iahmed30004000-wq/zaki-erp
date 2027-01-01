-- 0027_ship_lot_before_opening (1/1/2027, asked by the owner): units that left the shelf before the opening count of their warehouse are marked, so no batch is ever
-- taken for them (src/core/stock/mirror/before-opening.ts).
-- Additive: one column with a default, no row read or changed.
ALTER TABLE "ship_lot" ADD COLUMN IF NOT EXISTS "beforeOpening" BOOLEAN NOT NULL DEFAULT false;
