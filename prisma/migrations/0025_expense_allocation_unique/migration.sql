-- 0025_expense_allocation_unique (16/12): one expense gives one node of one level one share under one parent. Two rebuilds of a month racing each other used to be able to write the whole set twice
-- (a lock now serializes them; this is the second wall). Additive: one unique index, no column, no row touched. `parentId` is nullable, so the key reads it as '' (a root row has no parent).
-- If the table already holds a duplicate (it would be derived data from such a race), the index is NOT made and the migration says so: the next rebuild of that month removes the extra rows,
-- and this migration is run again by hand. Nothing is deleted here.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM "expense_allocation" GROUP BY "expenseId", "level", "nodeId", COALESCE("parentId", '') HAVING count(*) > 1) THEN
    RAISE NOTICE '0025: duplicate expense_allocation rows exist, the unique index was not created; rebuild the month and run this file again';
  ELSE
    CREATE UNIQUE INDEX IF NOT EXISTS "expense_allocation_share_key" ON "expense_allocation" ("expenseId", "level", "nodeId", (COALESCE("parentId", '')));
  END IF;
END $$;
