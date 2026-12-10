-- AlterTable
ALTER TABLE "journal_line" ADD COLUMN     "transferId" TEXT;

-- CreateTable
CREATE TABLE "transfer" (
    "id" TEXT NOT NULL,
    "number" TEXT NOT NULL,
    "fromWarehouseId" TEXT NOT NULL,
    "toWarehouseId" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'DRAFT',
    "note" TEXT,
    "draftCosts" JSONB,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "sentAt" TIMESTAMP(3),
    "sentById" TEXT,
    "receivedAt" TIMESTAMP(3),
    "receivedById" TEXT,
    "cancelledAt" TIMESTAMP(3),

    CONSTRAINT "transfer_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "transfer_line" (
    "id" TEXT NOT NULL,
    "transferId" TEXT NOT NULL,
    "itemId" TEXT NOT NULL,
    "itemVariantId" TEXT,
    "qtySent" DECIMAL(18,3) NOT NULL,
    "qtyReceived" DECIMAL(18,3),
    "valueOutBase" DECIMAL(18,6),
    "unitCostInBase" DECIMAL(18,6),
    "fromBefore" DECIMAL(18,3),
    "toBefore" DECIMAL(18,3),

    CONSTRAINT "transfer_line_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "transfer_lot" (
    "id" TEXT NOT NULL,
    "transferId" TEXT NOT NULL,
    "lineId" TEXT NOT NULL,
    "sourceBatchId" TEXT NOT NULL,
    "qty" DECIMAL(18,3) NOT NULL,
    "valueBase" DECIMAL(18,6) NOT NULL,
    "fifoAt" TIMESTAMP(3) NOT NULL,
    "qtyReceived" DECIMAL(18,3),
    "arrivalBatchId" TEXT,

    CONSTRAINT "transfer_lot_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "transfer_cost" (
    "id" TEXT NOT NULL,
    "transferId" TEXT NOT NULL,
    "phase" TEXT NOT NULL,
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

    CONSTRAINT "transfer_cost_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "transfer_number_key" ON "transfer"("number");

-- CreateIndex
CREATE INDEX "transfer_status_idx" ON "transfer"("status");

-- CreateIndex
CREATE INDEX "transfer_fromWarehouseId_idx" ON "transfer"("fromWarehouseId");

-- CreateIndex
CREATE INDEX "transfer_toWarehouseId_idx" ON "transfer"("toWarehouseId");

-- CreateIndex
CREATE INDEX "transfer_line_transferId_idx" ON "transfer_line"("transferId");

-- CreateIndex
CREATE INDEX "transfer_lot_transferId_idx" ON "transfer_lot"("transferId");

-- CreateIndex
CREATE INDEX "transfer_lot_lineId_idx" ON "transfer_lot"("lineId");

-- CreateIndex
CREATE INDEX "transfer_cost_transferId_idx" ON "transfer_cost"("transferId");

-- CreateIndex
CREATE INDEX "journal_line_transferId_account_idx" ON "journal_line"("transferId", "account");

-- AddForeignKey
ALTER TABLE "transfer_line" ADD CONSTRAINT "transfer_line_transferId_fkey" FOREIGN KEY ("transferId") REFERENCES "transfer"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "transfer_lot" ADD CONSTRAINT "transfer_lot_lineId_fkey" FOREIGN KEY ("lineId") REFERENCES "transfer_line"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "transfer_cost" ADD CONSTRAINT "transfer_cost_transferId_fkey" FOREIGN KEY ("transferId") REFERENCES "transfer"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- A transfer's number.
CREATE SEQUENCE transfer_number_seq START 1;

-- What a transfer is stays written once: who, from where, to where. Its status and its figures move forward; nothing is deleted.
CREATE OR REPLACE FUNCTION transfer_is_write_once() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'a transfer is never deleted: cancel it';
  END IF;
  IF NEW."number" IS DISTINCT FROM OLD."number" OR NEW."fromWarehouseId" IS DISTINCT FROM OLD."fromWarehouseId"
     OR NEW."toWarehouseId" IS DISTINCT FROM OLD."toWarehouseId" OR NEW."createdById" IS DISTINCT FROM OLD."createdById" THEN
    RAISE EXCEPTION 'what a transfer was opened as is written once';
  END IF;
  IF OLD."status" IN ('RECEIVED', 'RECEIVED_WITH_DIFFERENCE', 'CANCELLED') AND NEW."status" IS DISTINCT FROM OLD."status" THEN
    RAISE EXCEPTION 'a finished transfer does not change';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER transfer_write_once BEFORE UPDATE OR DELETE ON "transfer" FOR EACH ROW EXECUTE FUNCTION transfer_is_write_once();

-- A line and a lot keep what was sent; only what the receiver counted and what it came to are written later, once.
CREATE OR REPLACE FUNCTION transfer_line_is_write_once() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION '% rows are never deleted', TG_TABLE_NAME;
  END IF;
  IF TG_TABLE_NAME = 'transfer_line' THEN
    IF NEW."transferId" IS DISTINCT FROM OLD."transferId" OR NEW."itemId" IS DISTINCT FROM OLD."itemId" OR NEW."itemVariantId" IS DISTINCT FROM OLD."itemVariantId"
       OR NEW."qtySent" IS DISTINCT FROM OLD."qtySent" THEN
      RAISE EXCEPTION 'what was sent is written once';
    END IF;
    IF OLD."qtyReceived" IS NOT NULL AND NEW."qtyReceived" IS DISTINCT FROM OLD."qtyReceived" THEN
      RAISE EXCEPTION 'what was counted is written once';
    END IF;
    IF OLD."valueOutBase" IS NOT NULL AND NEW."valueOutBase" IS DISTINCT FROM OLD."valueOutBase" THEN
      RAISE EXCEPTION 'what left is written once';
    END IF;
  ELSE
    IF NEW."transferId" IS DISTINCT FROM OLD."transferId" OR NEW."lineId" IS DISTINCT FROM OLD."lineId" OR NEW."sourceBatchId" IS DISTINCT FROM OLD."sourceBatchId"
       OR NEW."qty" IS DISTINCT FROM OLD."qty" OR NEW."valueBase" IS DISTINCT FROM OLD."valueBase" OR NEW."fifoAt" IS DISTINCT FROM OLD."fifoAt" THEN
      RAISE EXCEPTION 'what a lot carried out is written once';
    END IF;
    IF OLD."qtyReceived" IS NOT NULL AND NEW."qtyReceived" IS DISTINCT FROM OLD."qtyReceived" THEN
      RAISE EXCEPTION 'what was counted is written once';
    END IF;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER transfer_line_write_once BEFORE UPDATE OR DELETE ON "transfer_line" FOR EACH ROW EXECUTE FUNCTION transfer_line_is_write_once();
CREATE TRIGGER transfer_lot_write_once BEFORE UPDATE OR DELETE ON "transfer_lot" FOR EACH ROW EXECUTE FUNCTION transfer_line_is_write_once();

-- A paid cost is a row that never changes; undoing it is a reversing journal entry.
CREATE TRIGGER transfer_cost_append_only BEFORE UPDATE OR DELETE ON "transfer_cost" FOR EACH ROW EXECUTE FUNCTION stock_row_is_append_only();
