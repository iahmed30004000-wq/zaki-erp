-- AlterTable
ALTER TABLE "journal_line" ADD COLUMN     "assemblyOrderId" TEXT;

-- CreateTable
CREATE TABLE "assembly_order" (
    "id" TEXT NOT NULL,
    "number" TEXT NOT NULL,
    "kind" TEXT NOT NULL DEFAULT 'BUILD',
    "productItemId" TEXT NOT NULL,
    "warehouseId" TEXT NOT NULL,
    "recipeVersionId" TEXT,
    "status" TEXT NOT NULL DEFAULT 'OPEN',
    "plannedQty" DECIMAL(18,3),
    "producedQty" DECIMAL(18,3),
    "wasteNote" TEXT,
    "outputBatchId" TEXT,
    "recipeOffer" TEXT NOT NULL DEFAULT 'NONE',
    "openedById" TEXT NOT NULL,
    "openedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finishedAt" TIMESTAMP(3),

    CONSTRAINT "assembly_order_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "assembly_pull" (
    "id" TEXT NOT NULL,
    "assemblyOrderId" TEXT NOT NULL,
    "pullNo" INTEGER NOT NULL,
    "materialItemId" TEXT NOT NULL,
    "batchId" TEXT NOT NULL,
    "qty" DECIMAL(18,3) NOT NULL,
    "valueBase" DECIMAL(18,6) NOT NULL,
    "unpriced" BOOLEAN NOT NULL DEFAULT false,
    "reversalOfId" TEXT,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "assembly_pull_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "assembly_reprice" (
    "id" TEXT NOT NULL,
    "assemblyOrderId" TEXT NOT NULL,
    "pullId" TEXT NOT NULL,
    "valueBase" DECIMAL(18,6) NOT NULL,
    "journalEntryId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "assembly_reprice_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "assembly_cost" (
    "id" TEXT NOT NULL,
    "assemblyOrderId" TEXT NOT NULL,
    "costTypeId" TEXT NOT NULL,
    "amount" DECIMAL(18,3) NOT NULL,
    "currencyCode" TEXT NOT NULL,
    "rate" DECIMAL(24,12) NOT NULL,
    "amountBase" DECIMAL(18,6) NOT NULL,
    "walletId" TEXT NOT NULL,
    "commissionAmount" DECIMAL(18,3),
    "commissionBase" DECIMAL(18,6),
    "journalEntryId" TEXT,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "assembly_cost_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "batch_component" (
    "id" TEXT NOT NULL,
    "batchId" TEXT NOT NULL,
    "materialItemId" TEXT NOT NULL,
    "qty" DECIMAL(18,3) NOT NULL,
    "valueBase" DECIMAL(18,6) NOT NULL,

    CONSTRAINT "batch_component_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "assembly_order_number_key" ON "assembly_order"("number");

-- CreateIndex
CREATE INDEX "assembly_order_status_openedAt_idx" ON "assembly_order"("status", "openedAt");

-- CreateIndex
CREATE UNIQUE INDEX "assembly_pull_reversalOfId_key" ON "assembly_pull"("reversalOfId");

-- CreateIndex
CREATE INDEX "assembly_pull_assemblyOrderId_pullNo_idx" ON "assembly_pull"("assemblyOrderId", "pullNo");

-- CreateIndex
CREATE INDEX "assembly_pull_batchId_idx" ON "assembly_pull"("batchId");

-- CreateIndex
CREATE INDEX "assembly_reprice_assemblyOrderId_idx" ON "assembly_reprice"("assemblyOrderId");

-- CreateIndex
CREATE INDEX "assembly_cost_assemblyOrderId_idx" ON "assembly_cost"("assemblyOrderId");

-- CreateIndex
CREATE UNIQUE INDEX "batch_component_batchId_materialItemId_key" ON "batch_component"("batchId", "materialItemId");

-- CreateIndex
CREATE INDEX "journal_line_assemblyOrderId_account_idx" ON "journal_line"("assemblyOrderId", "account");

-- AddForeignKey
ALTER TABLE "assembly_pull" ADD CONSTRAINT "assembly_pull_assemblyOrderId_fkey" FOREIGN KEY ("assemblyOrderId") REFERENCES "assembly_order"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "assembly_reprice" ADD CONSTRAINT "assembly_reprice_pullId_fkey" FOREIGN KEY ("pullId") REFERENCES "assembly_pull"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "assembly_cost" ADD CONSTRAINT "assembly_cost_assemblyOrderId_fkey" FOREIGN KEY ("assemblyOrderId") REFERENCES "assembly_order"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- The number of an order, from a sequence (never reused).
CREATE SEQUENCE "assembly_number_seq";

-- An order's identity is written once; its state moves (status, produced, output, the recipe offer). Nothing is deleted.
CREATE OR REPLACE FUNCTION assembly_order_is_write_once() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'an assembly order is never deleted: cancel it';
  END IF;
  IF NEW."number" IS DISTINCT FROM OLD."number" OR NEW."kind" IS DISTINCT FROM OLD."kind" OR NEW."productItemId" IS DISTINCT FROM OLD."productItemId"
     OR NEW."warehouseId" IS DISTINCT FROM OLD."warehouseId" OR NEW."recipeVersionId" IS DISTINCT FROM OLD."recipeVersionId"
     OR NEW."openedById" IS DISTINCT FROM OLD."openedById" OR NEW."openedAt" IS DISTINCT FROM OLD."openedAt" THEN
    RAISE EXCEPTION 'what an assembly order was opened as is written once';
  END IF;
  IF OLD."status" <> 'OPEN' AND NEW."status" IS DISTINCT FROM OLD."status" THEN
    RAISE EXCEPTION 'a finished or cancelled order does not reopen';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER assembly_order_write_once BEFORE UPDATE OR DELETE ON "assembly_order"
  FOR EACH ROW EXECUTE FUNCTION assembly_order_is_write_once();

-- A pull, a cost, a re-pricing and what went into a batch are written once: a mistake is a reversing row.
CREATE OR REPLACE FUNCTION assembly_row_is_append_only() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION '% rows are written once: add a reversing row instead', TG_TABLE_NAME;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER assembly_pull_append_only BEFORE UPDATE OR DELETE ON "assembly_pull" FOR EACH ROW EXECUTE FUNCTION assembly_row_is_append_only();
CREATE TRIGGER assembly_cost_append_only BEFORE UPDATE OR DELETE ON "assembly_cost" FOR EACH ROW EXECUTE FUNCTION assembly_row_is_append_only();
CREATE TRIGGER assembly_reprice_append_only BEFORE UPDATE OR DELETE ON "assembly_reprice" FOR EACH ROW EXECUTE FUNCTION assembly_row_is_append_only();
CREATE TRIGGER batch_component_append_only BEFORE UPDATE OR DELETE ON "batch_component" FOR EACH ROW EXECUTE FUNCTION assembly_row_is_append_only();
