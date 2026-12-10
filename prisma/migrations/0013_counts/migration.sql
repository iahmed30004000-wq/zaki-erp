-- CreateTable
CREATE TABLE "count_sheet" (
    "id" TEXT NOT NULL,
    "number" TEXT NOT NULL,
    "warehouseId" TEXT NOT NULL,
    "mode" TEXT NOT NULL DEFAULT 'REGULAR',
    "status" TEXT NOT NULL DEFAULT 'OPEN',
    "openedById" TEXT NOT NULL,
    "openedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "writerIds" TEXT[],
    "submittedById" TEXT,
    "submittedAt" TIMESTAMP(3),
    "decidedById" TEXT,
    "decidedAt" TIMESTAMP(3),
    "decisionNote" TEXT,
    "ageDay" TEXT,

    CONSTRAINT "count_sheet_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "count_line" (
    "id" TEXT NOT NULL,
    "sheetId" TEXT NOT NULL,
    "itemId" TEXT NOT NULL,
    "itemVariantId" TEXT,
    "counted" DECIMAL(18,3),
    "expected" DECIMAL(18,3),
    "unitCost" DECIMAL(18,6),
    "costNote" TEXT,
    "applied" DECIMAL(18,3),
    "valueBase" DECIMAL(18,6),
    "damageOrderId" TEXT,
    "batchId" TEXT,
    "writtenById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "count_line_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "recon_run" (
    "id" TEXT NOT NULL,
    "at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "status" TEXT NOT NULL,
    "checked" INTEGER NOT NULL,
    "diffs" INTEGER NOT NULL,

    CONSTRAINT "recon_run_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "recon_diff" (
    "id" TEXT NOT NULL,
    "runId" TEXT NOT NULL,
    "warehouseId" TEXT NOT NULL,
    "itemId" TEXT NOT NULL,
    "itemVariantId" TEXT,
    "field" TEXT NOT NULL,
    "erpValue" DECIMAL(18,3) NOT NULL,
    "omsValue" DECIMAL(18,3) NOT NULL,
    "closedAt" TIMESTAMP(3),
    "closedNote" TEXT,

    CONSTRAINT "recon_diff_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "count_sheet_number_key" ON "count_sheet"("number");

-- CreateIndex
CREATE INDEX "count_sheet_warehouseId_status_idx" ON "count_sheet"("warehouseId", "status");

-- CreateIndex
CREATE INDEX "count_line_sheetId_idx" ON "count_line"("sheetId");

-- CreateIndex
CREATE INDEX "recon_diff_runId_idx" ON "recon_diff"("runId");

-- AddForeignKey
ALTER TABLE "count_line" ADD CONSTRAINT "count_line_sheetId_fkey" FOREIGN KEY ("sheetId") REFERENCES "count_sheet"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "recon_diff" ADD CONSTRAINT "recon_diff_runId_fkey" FOREIGN KEY ("runId") REFERENCES "recon_run"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Numbers.
CREATE SEQUENCE count_number_seq START 1;

-- A count sheet: who and where it was opened for is written once; it moves forward only (OPEN → SUBMITTED → APPROVED, or VOIDED); and approving is for
-- someone who neither typed a figure on it nor submitted it: two hands.
CREATE OR REPLACE FUNCTION count_sheet_is_write_once() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'a count sheet is never deleted: void it';
  END IF;
  IF NEW."number" IS DISTINCT FROM OLD."number" OR NEW."warehouseId" IS DISTINCT FROM OLD."warehouseId" OR NEW."mode" IS DISTINCT FROM OLD."mode"
     OR NEW."openedById" IS DISTINCT FROM OLD."openedById" OR NEW."openedAt" IS DISTINCT FROM OLD."openedAt" THEN
    RAISE EXCEPTION 'what a count sheet was opened for is written once';
  END IF;
  IF OLD."status" IN ('APPROVED', 'VOIDED') THEN
    RAISE EXCEPTION 'a decided count sheet does not change';
  END IF;
  IF OLD."status" = 'SUBMITTED' AND NEW."status" = 'OPEN' THEN
    RAISE EXCEPTION 'a submitted count sheet does not go back';
  END IF;
  IF OLD."status" <> 'OPEN' AND NEW."writerIds" IS DISTINCT FROM OLD."writerIds" THEN
    RAISE EXCEPTION 'nobody writes on a count sheet that is no longer open';
  END IF;
  IF NEW."status" = 'APPROVED' THEN
    IF OLD."status" <> 'SUBMITTED' THEN
      RAISE EXCEPTION 'only a submitted count sheet is approved';
    END IF;
    IF NEW."decidedById" IS NULL OR NEW."decidedById" = ANY (NEW."writerIds") OR NEW."decidedById" IS NOT DISTINCT FROM NEW."submittedById" OR NEW."decidedById" = NEW."openedById" THEN
      RAISE EXCEPTION 'the person who counted cannot approve: two hands';
    END IF;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER count_sheet_write_once BEFORE UPDATE OR DELETE ON "count_sheet" FOR EACH ROW EXECUTE FUNCTION count_sheet_is_write_once();

-- A count line: no delete; what was counted changes only while the sheet is open; the expected figure is written once (at submit); what approval applied is written once.
CREATE OR REPLACE FUNCTION count_line_is_write_once() RETURNS trigger AS $$
DECLARE sheet_status text;
BEGIN
  IF TG_OP = 'DELETE' THEN
    SELECT "status" INTO sheet_status FROM "count_sheet" WHERE "id" = OLD."sheetId";
    IF sheet_status IS DISTINCT FROM 'OPEN' THEN
      RAISE EXCEPTION 'a line of a count sheet that is no longer open is never deleted';
    END IF;
    RETURN OLD;
  END IF;
  IF NEW."sheetId" IS DISTINCT FROM OLD."sheetId" OR NEW."itemId" IS DISTINCT FROM OLD."itemId" OR NEW."itemVariantId" IS DISTINCT FROM OLD."itemVariantId" THEN
    RAISE EXCEPTION 'what a count line is about is written once';
  END IF;
  SELECT "status" INTO sheet_status FROM "count_sheet" WHERE "id" = NEW."sheetId";
  IF sheet_status <> 'OPEN' AND NEW."counted" IS DISTINCT FROM OLD."counted" THEN
    RAISE EXCEPTION 'the figures of a submitted count sheet do not change';
  END IF;
  IF OLD."expected" IS NOT NULL AND NEW."expected" IS DISTINCT FROM OLD."expected" THEN
    RAISE EXCEPTION 'the expected figure is frozen when the sheet is submitted';
  END IF;
  IF sheet_status IN ('APPROVED', 'VOIDED') AND (NEW."unitCost" IS DISTINCT FROM OLD."unitCost" OR NEW."counted" IS DISTINCT FROM OLD."counted") THEN
    RAISE EXCEPTION 'a decided count sheet does not change';
  END IF;
  IF OLD."applied" IS NOT NULL AND (NEW."applied" IS DISTINCT FROM OLD."applied" OR NEW."valueBase" IS DISTINCT FROM OLD."valueBase") THEN
    RAISE EXCEPTION 'what an approval applied is written once';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER count_line_write_once BEFORE UPDATE OR DELETE ON "count_line" FOR EACH ROW EXECUTE FUNCTION count_line_is_write_once();

-- The reason a counted shortage is written off under (an editable list row, like the others).
INSERT INTO "damage_reason" ("id", "name", "defaultOutcome", "expenseTypeId", "needsNote", "sortOrder")
VALUES (gen_random_uuid()::text, 'فرق جرد', 'LOSS', NULL, false, 90)
ON CONFLICT ("name") DO NOTHING;
