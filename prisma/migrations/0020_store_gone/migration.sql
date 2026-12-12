-- S26d: a store that is gone from the order system is marked gone (kept in history, out of every list and choice). Additive only: one nullable column.
ALTER TABLE "store_mirror" ADD COLUMN "goneAt" TIMESTAMP(3);
