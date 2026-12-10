-- 0015_statements: the money link from the ERP's side (S14): what the order system's statements, receipts and corrections did to the books. Additive only.
-- One existing trigger function is replaced so that a courier STATEMENT receivable, while it is still open, may follow the corrections the order system sends
-- (what is owed changes with them; every change is its own ledger entry). Every other receivable stays «written once».

-- CreateTable
CREATE TABLE "statement_posting" (
    "id" TEXT NOT NULL,
    "omsStatementId" TEXT NOT NULL,
    "kind" TEXT NOT NULL DEFAULT 'STATEMENT',
    "storeId" TEXT NOT NULL,
    "courierCode" TEXT NOT NULL,
    "courierName" TEXT NOT NULL,
    "currencyCode" TEXT NOT NULL,
    "total" DECIMAL(18,3) NOT NULL,
    "feeTotal" DECIMAL(18,3) NOT NULL DEFAULT 0,
    "state" TEXT NOT NULL,
    "receivableId" TEXT,
    "receivedTotal" DECIMAL(18,3) NOT NULL DEFAULT 0,
    "gap" DECIMAL(18,3) NOT NULL DEFAULT 0,
    "gapCode" TEXT,
    "matchedOn" DATE NOT NULL,
    "approvedOn" DATE,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "statement_posting_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "statement_order" (
    "id" TEXT NOT NULL,
    "postingId" TEXT NOT NULL,
    "omsOrderId" TEXT NOT NULL,
    "collected" DECIMAL(18,3) NOT NULL,
    "courierFee" DECIMAL(18,3) NOT NULL,

    CONSTRAINT "statement_order_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "statement_share" (
    "id" TEXT NOT NULL,
    "postingId" TEXT NOT NULL,
    "omsOrderId" TEXT NOT NULL,
    "omsOrderItemId" TEXT NOT NULL,
    "storeId" TEXT NOT NULL,
    "itemId" TEXT NOT NULL,
    "itemVariantId" TEXT,
    "pieces" INTEGER NOT NULL,
    "netAmount" DECIMAL(18,3) NOT NULL,
    "netBase" DECIMAL(18,6) NOT NULL,
    "day" DATE NOT NULL,

    CONSTRAINT "statement_share_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "statement_receipt" (
    "id" TEXT NOT NULL,
    "postingId" TEXT NOT NULL,
    "omsReceiptId" TEXT NOT NULL,
    "walletId" TEXT NOT NULL,
    "amount" DECIMAL(18,3) NOT NULL,
    "currencyCode" TEXT NOT NULL,
    "occurredOn" DATE NOT NULL,
    "entryId" TEXT NOT NULL,

    CONSTRAINT "statement_receipt_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "statement_posting_omsStatementId_key" ON "statement_posting"("omsStatementId");

-- CreateIndex
CREATE INDEX "statement_posting_storeId_matchedOn_idx" ON "statement_posting"("storeId", "matchedOn");

-- CreateIndex
CREATE UNIQUE INDEX "statement_order_postingId_omsOrderId_key" ON "statement_order"("postingId", "omsOrderId");

-- CreateIndex
CREATE INDEX "statement_share_storeId_day_idx" ON "statement_share"("storeId", "day");

-- CreateIndex
CREATE UNIQUE INDEX "statement_share_postingId_omsOrderItemId_key" ON "statement_share"("postingId", "omsOrderItemId");

-- CreateIndex
CREATE UNIQUE INDEX "statement_receipt_omsReceiptId_key" ON "statement_receipt"("omsReceiptId");

-- CreateIndex
CREATE INDEX "statement_receipt_postingId_idx" ON "statement_receipt"("postingId");

-- AddForeignKey
ALTER TABLE "statement_order" ADD CONSTRAINT "statement_order_postingId_fkey" FOREIGN KEY ("postingId") REFERENCES "statement_posting"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "statement_share" ADD CONSTRAINT "statement_share_postingId_fkey" FOREIGN KEY ("postingId") REFERENCES "statement_posting"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "statement_receipt" ADD CONSTRAINT "statement_receipt_postingId_fkey" FOREIGN KEY ("postingId") REFERENCES "statement_posting"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- The type under which a gap between a statement and its receipts is written off (the owner may rename it; the name is a setting).
INSERT INTO "expense_type" ("id", "name", "group", "defaultLevel", "defaultSplit", "isActive")
VALUES (gen_random_uuid()::text, 'فرق تحصيل', 'مبيعات', 'STORE', 'EQUAL', true)
ON CONFLICT ("name") DO NOTHING;

CREATE OR REPLACE FUNCTION receivable_is_write_once() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'a receivable is never deleted';
  END IF;
  IF NEW."number" IS DISTINCT FROM OLD."number" OR NEW."kind" IS DISTINCT FROM OLD."kind" OR NEW."debtorKind" IS DISTINCT FROM OLD."debtorKind"
     OR NEW."debtorRef" IS DISTINCT FROM OLD."debtorRef" OR NEW."currencyCode" IS DISTINCT FROM OLD."currencyCode"
     OR NEW."docType" IS DISTINCT FROM OLD."docType" OR NEW."docId" IS DISTINCT FROM OLD."docId"
     OR NEW."openedOn" IS DISTINCT FROM OLD."openedOn" THEN
    RAISE EXCEPTION 'what is owed is written once';
  END IF;
  IF (NEW."amount" IS DISTINCT FROM OLD."amount" OR NEW."amountBase" IS DISTINCT FROM OLD."amountBase")
     AND NOT (OLD."kind" = 'COURIER_STATEMENT' AND OLD."status" = 'OPEN' AND NEW."status" = 'OPEN') THEN
    RAISE EXCEPTION 'what is owed is written once';
  END IF;
  IF OLD."status" <> 'OPEN' THEN
    RAISE EXCEPTION 'a settled receivable does not change';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
