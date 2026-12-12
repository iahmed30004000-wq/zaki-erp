-- Rollback of 0020_store_gone (run by hand; never in CI). The marks are lost; the stores themselves stay.
ALTER TABLE "store_mirror" DROP COLUMN IF EXISTS "goneAt";
