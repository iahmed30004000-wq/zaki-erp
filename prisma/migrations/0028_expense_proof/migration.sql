-- 0028_expense_proof (2/1/2027, the owner's money order): an expense may carry the photo of its receipt («صورة الإيصال»), kept in proof_file like a
-- batch's receipt. The ERP is the only place an expense's details live. Additive: one nullable column and one index, no row touched (an expense is
-- written once; the column is set when it is written).
ALTER TABLE "expense" ADD COLUMN IF NOT EXISTS "proofFileId" TEXT;
CREATE INDEX IF NOT EXISTS "expense_proofFileId_idx" ON "expense" ("proofFileId");
