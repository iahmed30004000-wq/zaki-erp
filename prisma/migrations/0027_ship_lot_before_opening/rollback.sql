-- Rollback of 0027_ship_lot_before_opening. The old code ignores the column; dropping it only forgets which lots left before an opening count.
ALTER TABLE "ship_lot" DROP COLUMN IF EXISTS "beforeOpening";
