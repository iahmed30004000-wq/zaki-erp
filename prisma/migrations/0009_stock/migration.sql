-- CreateTable
CREATE TABLE "batch" (
    "id" TEXT NOT NULL,
    "number" TEXT NOT NULL,
    "itemId" TEXT NOT NULL,
    "warehouseId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'OPEN',
    "supplierId" TEXT,
    "receivedAt" TIMESTAMP(3) NOT NULL,
    "fifoAt" TIMESTAMP(3) NOT NULL,
    "qtyIn" DECIMAL(18,3) NOT NULL,
    "qtyOnHand" DECIMAL(18,3) NOT NULL,
    "valueBase" DECIMAL(18,6) NOT NULL,
    "sourceBatchId" TEXT,
    "assemblyOrderId" TEXT,
    "note" TEXT,
    "costPending" BOOLEAN NOT NULL DEFAULT false,
    "proofFileId" TEXT,
    "proofNote" TEXT,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "batch_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "batch_variant_qty" (
    "id" TEXT NOT NULL,
    "batchId" TEXT NOT NULL,
    "itemVariantId" TEXT NOT NULL,
    "qtyIn" DECIMAL(18,3) NOT NULL,
    "qtyOnHand" DECIMAL(18,3) NOT NULL,

    CONSTRAINT "batch_variant_qty_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "batch_cost_line" (
    "id" TEXT NOT NULL,
    "batchId" TEXT NOT NULL,
    "costTypeId" TEXT NOT NULL,
    "amount" DECIMAL(18,3) NOT NULL,
    "currencyCode" TEXT NOT NULL,
    "rate" DECIMAL(24,12) NOT NULL,
    "amountBase" DECIMAL(18,6) NOT NULL,
    "walletId" TEXT,
    "commissionAmount" DECIMAL(18,3),
    "commissionBase" DECIMAL(18,6),
    "appliesTo" TEXT NOT NULL,
    "journalEntryId" TEXT,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "batch_cost_line_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "batch_price_correction" (
    "id" TEXT NOT NULL,
    "batchId" TEXT NOT NULL,
    "seq" INTEGER NOT NULL,
    "totalBase" DECIMAL(18,6) NOT NULL,
    "deltaBase" DECIMAL(18,6) NOT NULL DEFAULT 0,
    "reason" TEXT NOT NULL,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "batch_price_correction_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "stock_move" (
    "id" TEXT NOT NULL,
    "seq" BIGSERIAL NOT NULL,
    "at" TIMESTAMP(3) NOT NULL,
    "warehouseId" TEXT NOT NULL,
    "itemId" TEXT NOT NULL,
    "itemVariantId" TEXT,
    "batchId" TEXT,
    "type" TEXT NOT NULL,
    "bucket" TEXT NOT NULL,
    "qty" DECIMAL(18,3) NOT NULL,
    "valueBase" DECIMAL(18,6) NOT NULL,
    "docType" TEXT NOT NULL,
    "docId" TEXT NOT NULL,
    "orderRef" TEXT,
    "key" TEXT NOT NULL,
    "createdById" TEXT,

    CONSTRAINT "stock_move_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "counter_mirror" (
    "id" TEXT NOT NULL,
    "warehouseId" TEXT NOT NULL,
    "itemId" TEXT NOT NULL,
    "itemVariantId" TEXT NOT NULL DEFAULT '',
    "reserved" INTEGER NOT NULL DEFAULT 0,
    "shipped" INTEGER NOT NULL DEFAULT 0,
    "lastSeq" BIGINT NOT NULL DEFAULT 0,

    CONSTRAINT "counter_mirror_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "proof_file" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "mime" TEXT NOT NULL,
    "size" INTEGER NOT NULL,
    "data" BYTEA NOT NULL,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "proof_file_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "batch_number_key" ON "batch"("number");

-- CreateIndex
CREATE INDEX "batch_warehouseId_itemId_fifoAt_idx" ON "batch"("warehouseId", "itemId", "fifoAt");

-- CreateIndex
CREATE UNIQUE INDEX "batch_variant_qty_batchId_itemVariantId_key" ON "batch_variant_qty"("batchId", "itemVariantId");

-- CreateIndex
CREATE INDEX "batch_cost_line_batchId_idx" ON "batch_cost_line"("batchId");

-- CreateIndex
CREATE UNIQUE INDEX "batch_price_correction_batchId_seq_key" ON "batch_price_correction"("batchId", "seq");

-- CreateIndex
CREATE UNIQUE INDEX "stock_move_seq_key" ON "stock_move"("seq");

-- CreateIndex
CREATE UNIQUE INDEX "stock_move_key_key" ON "stock_move"("key");

-- CreateIndex
CREATE INDEX "stock_move_warehouseId_itemId_at_idx" ON "stock_move"("warehouseId", "itemId", "at");

-- CreateIndex
CREATE INDEX "stock_move_batchId_idx" ON "stock_move"("batchId");

-- CreateIndex
CREATE UNIQUE INDEX "counter_mirror_warehouseId_itemId_itemVariantId_key" ON "counter_mirror"("warehouseId", "itemId", "itemVariantId");

-- AddForeignKey
ALTER TABLE "batch_variant_qty" ADD CONSTRAINT "batch_variant_qty_batchId_fkey" FOREIGN KEY ("batchId") REFERENCES "batch"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "batch_cost_line" ADD CONSTRAINT "batch_cost_line_batchId_fkey" FOREIGN KEY ("batchId") REFERENCES "batch"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "batch_price_correction" ADD CONSTRAINT "batch_price_correction_batchId_fkey" FOREIGN KEY ("batchId") REFERENCES "batch"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Quantities never go below zero: a shortage is a ship lot waiting for a batch (02 §3.5), never a negative batch.
ALTER TABLE "batch" ADD CONSTRAINT "batch_qty_on_hand_not_negative" CHECK ("qtyOnHand" >= 0 AND "qtyOnHand" <= "qtyIn");
ALTER TABLE "batch_variant_qty" ADD CONSTRAINT "batch_variant_qty_on_hand_not_negative" CHECK ("qtyOnHand" >= 0 AND "qtyOnHand" <= "qtyIn");

-- Batch numbers: a prefix (a setting) and six digits from this sequence, so two people never get the same one.
CREATE SEQUENCE "batch_number_seq" START 1;

-- A batch is never deleted, and what it was RECEIVED as never changes: only what is left of it moves (ported rule: Workspace mfg_ledger triggers).
CREATE OR REPLACE FUNCTION batch_receipt_is_write_once() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'a batch is never deleted: close it or reverse what was done';
  END IF;
  IF NEW."number" IS DISTINCT FROM OLD."number" OR NEW."itemId" IS DISTINCT FROM OLD."itemId" OR NEW."warehouseId" IS DISTINCT FROM OLD."warehouseId"
     OR NEW."kind" IS DISTINCT FROM OLD."kind" OR NEW."supplierId" IS DISTINCT FROM OLD."supplierId" OR NEW."receivedAt" IS DISTINCT FROM OLD."receivedAt"
     OR NEW."fifoAt" IS DISTINCT FROM OLD."fifoAt" OR NEW."qtyIn" IS DISTINCT FROM OLD."qtyIn" OR NEW."sourceBatchId" IS DISTINCT FROM OLD."sourceBatchId"
     OR NEW."assemblyOrderId" IS DISTINCT FROM OLD."assemblyOrderId" OR NEW."proofFileId" IS DISTINCT FROM OLD."proofFileId"
     OR NEW."proofNote" IS DISTINCT FROM OLD."proofNote" OR NEW."createdById" IS DISTINCT FROM OLD."createdById" THEN
    RAISE EXCEPTION 'what a batch was received as is written once: reverse or correct it instead';
  END IF;
  -- «بدون سعر» is cleared once and never set again
  IF OLD."costPending" = false AND NEW."costPending" = true THEN
    RAISE EXCEPTION 'a priced batch never goes back to «بدون سعر»: correct its price instead';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER batch_receipt_write_once BEFORE UPDATE OR DELETE ON "batch"
  FOR EACH ROW EXECUTE FUNCTION batch_receipt_is_write_once();

CREATE OR REPLACE FUNCTION batch_variant_is_write_once() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'a batch variant is never deleted';
  END IF;
  IF NEW."batchId" IS DISTINCT FROM OLD."batchId" OR NEW."itemVariantId" IS DISTINCT FROM OLD."itemVariantId" OR NEW."qtyIn" IS DISTINCT FROM OLD."qtyIn" THEN
    RAISE EXCEPTION 'what a batch variant was received as is written once';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER batch_variant_write_once BEFORE UPDATE OR DELETE ON "batch_variant_qty"
  FOR EACH ROW EXECUTE FUNCTION batch_variant_is_write_once();

-- A stock move, a cost line, a price correction and a proof photo are written once: a mistake is a new row that reverses it.
CREATE OR REPLACE FUNCTION stock_row_is_append_only() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION '% rows are written once: add a reversing row instead', TG_TABLE_NAME;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER stock_move_append_only BEFORE UPDATE OR DELETE ON "stock_move" FOR EACH ROW EXECUTE FUNCTION stock_row_is_append_only();
CREATE TRIGGER batch_cost_line_append_only BEFORE UPDATE OR DELETE ON "batch_cost_line" FOR EACH ROW EXECUTE FUNCTION stock_row_is_append_only();
CREATE TRIGGER batch_price_correction_append_only BEFORE UPDATE OR DELETE ON "batch_price_correction" FOR EACH ROW EXECUTE FUNCTION stock_row_is_append_only();
CREATE TRIGGER proof_file_append_only BEFORE UPDATE OR DELETE ON "proof_file" FOR EACH ROW EXECUTE FUNCTION stock_row_is_append_only();

-- The expense type a late price difference is booked under (a labelled sample the owner may rename or stop).
INSERT INTO "expense_type" ("id", "name", "group", "defaultLevel", "defaultSplit", "isActive")
VALUES (gen_random_uuid()::text, 'فرق أسعار الدفعات', 'مخزون', 'GENERAL', 'EQUAL', true)
ON CONFLICT ("name") DO NOTHING;
