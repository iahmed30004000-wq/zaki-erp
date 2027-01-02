-- Rollback of 0028: the index and the column. The photos stay in proof_file (a later 0028 finds them again only by hand).
DROP INDEX IF EXISTS "expense_proofFileId_idx";
ALTER TABLE "expense" DROP COLUMN IF EXISTS "proofFileId";
