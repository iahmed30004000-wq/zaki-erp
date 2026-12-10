-- CreateTable
CREATE TABLE "journal_entry" (
    "id" TEXT NOT NULL,
    "seq" BIGSERIAL NOT NULL,
    "occurredOn" DATE NOT NULL,
    "postedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "docType" TEXT NOT NULL,
    "docId" TEXT NOT NULL,
    "number" TEXT,
    "memo" TEXT,
    "key" TEXT NOT NULL,
    "reversalOfId" TEXT,
    "createdById" TEXT,

    CONSTRAINT "journal_entry_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "journal_line" (
    "id" TEXT NOT NULL,
    "entryId" TEXT NOT NULL,
    "pos" INTEGER NOT NULL,
    "account" TEXT NOT NULL,
    "amount" DECIMAL(18,3) NOT NULL,
    "currencyCode" TEXT NOT NULL,
    "rate" DECIMAL(24,12) NOT NULL,
    "amountBase" DECIMAL(18,6) NOT NULL,
    "walletId" TEXT,
    "warehouseId" TEXT,
    "itemId" TEXT,
    "batchId" TEXT,
    "expenseTypeId" TEXT,
    "partnerId" TEXT,
    "receivableId" TEXT,
    "countryId" TEXT,
    "storeId" TEXT,
    "campaignRef" TEXT,
    "orderRef" TEXT,
    "isCommission" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "journal_line_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "exchange_rate" (
    "id" TEXT NOT NULL,
    "date" DATE NOT NULL,
    "currencyCode" TEXT NOT NULL,
    "rate" DECIMAL(24,12) NOT NULL,
    "kind" TEXT NOT NULL,
    "source" TEXT,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "exchange_rate_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "journal_entry_seq_key" ON "journal_entry"("seq");

-- CreateIndex
CREATE UNIQUE INDEX "journal_entry_key_key" ON "journal_entry"("key");

-- CreateIndex
CREATE UNIQUE INDEX "journal_entry_reversalOfId_key" ON "journal_entry"("reversalOfId");

-- CreateIndex
CREATE INDEX "journal_entry_docType_docId_idx" ON "journal_entry"("docType", "docId");

-- CreateIndex
CREATE INDEX "journal_entry_occurredOn_idx" ON "journal_entry"("occurredOn");

-- CreateIndex
CREATE INDEX "journal_line_entryId_idx" ON "journal_line"("entryId");

-- CreateIndex
CREATE INDEX "journal_line_account_walletId_idx" ON "journal_line"("account", "walletId");

-- CreateIndex
CREATE INDEX "journal_line_storeId_account_idx" ON "journal_line"("storeId", "account");

-- CreateIndex
CREATE INDEX "journal_line_itemId_account_idx" ON "journal_line"("itemId", "account");

-- CreateIndex
CREATE INDEX "exchange_rate_currencyCode_date_idx" ON "exchange_rate"("currencyCode", "date");

-- CreateIndex
CREATE UNIQUE INDEX "exchange_rate_date_currencyCode_kind_key" ON "exchange_rate"("date", "currencyCode", "kind");

-- AddForeignKey
ALTER TABLE "journal_entry" ADD CONSTRAINT "journal_entry_reversalOfId_fkey" FOREIGN KEY ("reversalOfId") REFERENCES "journal_entry"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "journal_line" ADD CONSTRAINT "journal_line_entryId_fkey" FOREIGN KEY ("entryId") REFERENCES "journal_entry"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- The ledger is append-only: an UPDATE or a DELETE of an entry or a line is refused by the database itself.
CREATE OR REPLACE FUNCTION journal_append_only() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION '% is append-only: post a reversing entry instead', TG_TABLE_NAME;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER journal_entry_no_change BEFORE UPDATE OR DELETE ON "journal_entry"
  FOR EACH ROW EXECUTE FUNCTION journal_append_only();
CREATE TRIGGER journal_line_no_change BEFORE UPDATE OR DELETE ON "journal_line"
  FOR EACH ROW EXECUTE FUNCTION journal_append_only();

-- A second lock behind the code: at commit, the base amounts of one entry must add up to exactly zero.
CREATE OR REPLACE FUNCTION journal_entry_must_balance() RETURNS trigger AS $$
DECLARE total NUMERIC;
BEGIN
  SELECT COALESCE(SUM("amountBase"), 0) INTO total FROM "journal_line" WHERE "entryId" = NEW."entryId";
  IF total <> 0 THEN
    RAISE EXCEPTION 'journal entry % does not balance (sum of base amounts = %)', NEW."entryId", total;
  END IF;
  RETURN NULL;
END;
$$ LANGUAGE plpgsql;

CREATE CONSTRAINT TRIGGER journal_line_balanced AFTER INSERT ON "journal_line"
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION journal_entry_must_balance();
