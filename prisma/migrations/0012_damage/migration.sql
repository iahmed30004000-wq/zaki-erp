-- CreateTable
CREATE TABLE "damage_reason" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "defaultOutcome" TEXT NOT NULL,
    "expenseTypeId" TEXT,
    "needsNote" BOOLEAN NOT NULL DEFAULT false,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "damage_reason_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "damage_order" (
    "id" TEXT NOT NULL,
    "number" TEXT NOT NULL,
    "targetKind" TEXT NOT NULL,
    "warehouseId" TEXT NOT NULL,
    "itemId" TEXT NOT NULL,
    "itemVariantId" TEXT,
    "batchId" TEXT,
    "componentItemId" TEXT,
    "transferLineId" TEXT,
    "qty" DECIMAL(18,3) NOT NULL,
    "valueBase" DECIMAL(18,6),
    "reasonId" TEXT NOT NULL,
    "note" TEXT,
    "outcome" TEXT,
    "debtorKind" TEXT,
    "debtorRef" TEXT,
    "receivableId" TEXT,
    "partnerId" TEXT,
    "walletId" TEXT,
    "soldAmount" DECIMAL(18,3),
    "expenseTypeId" TEXT,
    "reworkOrderId" TEXT,
    "journalEntryId" TEXT,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "requestedById" TEXT NOT NULL,
    "requestedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "decidedById" TEXT,
    "decidedAt" TIMESTAMP(3),
    "decisionNote" TEXT,

    CONSTRAINT "damage_order_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "damage_lot" (
    "id" TEXT NOT NULL,
    "damageOrderId" TEXT NOT NULL,
    "batchId" TEXT NOT NULL,
    "itemVariantId" TEXT,
    "qty" DECIMAL(18,3) NOT NULL,

    CONSTRAINT "damage_lot_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "receivable" (
    "id" TEXT NOT NULL,
    "number" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "debtorKind" TEXT NOT NULL,
    "debtorRef" TEXT NOT NULL,
    "storeId" TEXT,
    "currencyCode" TEXT NOT NULL,
    "amount" DECIMAL(18,3) NOT NULL,
    "amountBase" DECIMAL(18,6) NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'OPEN',
    "docType" TEXT NOT NULL,
    "docId" TEXT NOT NULL,
    "openedOn" DATE NOT NULL,
    "settledOn" DATE,
    "settledWalletId" TEXT,
    "settledAmount" DECIMAL(18,3),
    "settleEntryId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "receivable_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "damage_reason_name_key" ON "damage_reason"("name");

-- CreateIndex
CREATE UNIQUE INDEX "damage_order_number_key" ON "damage_order"("number");

-- CreateIndex
CREATE INDEX "damage_order_status_idx" ON "damage_order"("status");

-- CreateIndex
CREATE INDEX "damage_order_batchId_idx" ON "damage_order"("batchId");

-- CreateIndex
CREATE INDEX "damage_lot_damageOrderId_idx" ON "damage_lot"("damageOrderId");

-- CreateIndex
CREATE INDEX "damage_lot_batchId_idx" ON "damage_lot"("batchId");

-- CreateIndex
CREATE UNIQUE INDEX "receivable_number_key" ON "receivable"("number");

-- CreateIndex
CREATE INDEX "receivable_status_kind_idx" ON "receivable"("status", "kind");

-- AddForeignKey
ALTER TABLE "damage_lot" ADD CONSTRAINT "damage_lot_damageOrderId_fkey" FOREIGN KEY ("damageOrderId") REFERENCES "damage_order"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Numbers.
CREATE SEQUENCE damage_number_seq START 1;
CREATE SEQUENCE receivable_number_seq START 1;

-- A damage order: what was asked for is written once; it is decided once; approving is for someone other than the one who asked, and the one who asked may withdraw it.
CREATE OR REPLACE FUNCTION damage_order_is_write_once() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'a damage order is never deleted: reject it';
  END IF;
  IF NEW."number" IS DISTINCT FROM OLD."number" OR NEW."targetKind" IS DISTINCT FROM OLD."targetKind" OR NEW."warehouseId" IS DISTINCT FROM OLD."warehouseId"
     OR NEW."itemId" IS DISTINCT FROM OLD."itemId" OR NEW."itemVariantId" IS DISTINCT FROM OLD."itemVariantId" OR NEW."batchId" IS DISTINCT FROM OLD."batchId"
     OR NEW."componentItemId" IS DISTINCT FROM OLD."componentItemId" OR NEW."transferLineId" IS DISTINCT FROM OLD."transferLineId" OR NEW."qty" IS DISTINCT FROM OLD."qty"
     OR NEW."reasonId" IS DISTINCT FROM OLD."reasonId" OR NEW."requestedById" IS DISTINCT FROM OLD."requestedById" OR NEW."requestedAt" IS DISTINCT FROM OLD."requestedAt" THEN
    RAISE EXCEPTION 'what a damage order asked for is written once';
  END IF;
  IF OLD."status" <> 'PENDING' THEN
    RAISE EXCEPTION 'a decided damage order does not change';
  END IF;
  IF NEW."status" = 'APPROVED' AND NEW."decidedById" IS NOT DISTINCT FROM NEW."requestedById" THEN
    RAISE EXCEPTION 'the person who asked cannot approve: two hands (they may withdraw it)';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER damage_order_write_once BEFORE UPDATE OR DELETE ON "damage_order" FOR EACH ROW EXECUTE FUNCTION damage_order_is_write_once();
CREATE TRIGGER damage_lot_append_only BEFORE UPDATE OR DELETE ON "damage_lot" FOR EACH ROW EXECUTE FUNCTION stock_row_is_append_only();

-- A receivable: what is owed is written once; it ends once, settled or written off.
CREATE OR REPLACE FUNCTION receivable_is_write_once() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'a receivable is never deleted';
  END IF;
  IF NEW."number" IS DISTINCT FROM OLD."number" OR NEW."kind" IS DISTINCT FROM OLD."kind" OR NEW."debtorKind" IS DISTINCT FROM OLD."debtorKind"
     OR NEW."debtorRef" IS DISTINCT FROM OLD."debtorRef" OR NEW."currencyCode" IS DISTINCT FROM OLD."currencyCode" OR NEW."amount" IS DISTINCT FROM OLD."amount"
     OR NEW."amountBase" IS DISTINCT FROM OLD."amountBase" OR NEW."docType" IS DISTINCT FROM OLD."docType" OR NEW."docId" IS DISTINCT FROM OLD."docId"
     OR NEW."openedOn" IS DISTINCT FROM OLD."openedOn" THEN
    RAISE EXCEPTION 'what is owed is written once';
  END IF;
  IF OLD."status" <> 'OPEN' THEN
    RAISE EXCEPTION 'a settled receivable does not change';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER receivable_write_once BEFORE UPDATE OR DELETE ON "receivable" FOR EACH ROW EXECUTE FUNCTION receivable_is_write_once();

-- The expense type of free samples and gifts (a labelled sample the owner may rename or stop), and the ten reasons with the outcome each one starts from.
INSERT INTO "expense_type" ("id", "name", "group", "defaultLevel", "defaultSplit", "isActive")
VALUES (gen_random_uuid()::text, 'عيّنات وهدايا', 'مخزون', 'GENERAL', 'EQUAL', true)
ON CONFLICT ("name") DO NOTHING;

INSERT INTO "damage_reason" ("id", "name", "defaultOutcome", "expenseTypeId", "needsNote", "sortOrder") VALUES
  (gen_random_uuid()::text, 'تالف', 'LOSS', NULL, false, 10),
  (gen_random_uuid()::text, 'منتهي', 'LOSS', NULL, false, 20),
  (gen_random_uuid()::text, 'عيّنات وهدايا', 'EXPENSE', (SELECT "id" FROM "expense_type" WHERE "name" = 'عيّنات وهدايا'), false, 30),
  (gen_random_uuid()::text, 'مرتجع للمورّد', 'COMPENSATED', NULL, false, 40),
  (gen_random_uuid()::text, 'بيع برّا النظام', 'SOLD_OUTSIDE', NULL, false, 50),
  (gen_random_uuid()::text, 'سحب شريك', 'PARTNER', NULL, false, 60),
  (gen_random_uuid()::text, 'أخرى', 'LOSS', NULL, true, 70),
  (gen_random_uuid()::text, 'هدر تصنيع', 'LOSS', NULL, false, 80),
  (gen_random_uuid()::text, 'ضياع بالنقل', 'COMPENSATED', NULL, false, 90),
  (gen_random_uuid()::text, 'مرتجع تالف', 'LOSS', NULL, false, 100)
ON CONFLICT ("name") DO NOTHING;
