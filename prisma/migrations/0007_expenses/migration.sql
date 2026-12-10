-- CreateTable
CREATE TABLE "store_warehouse_link" (
    "id" TEXT NOT NULL,
    "storeId" TEXT NOT NULL,
    "warehouseId" TEXT NOT NULL,
    "priority" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

CONSTRAINT "store_warehouse_link_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "expense" (
    "id" TEXT NOT NULL,
    "expenseTypeId" TEXT NOT NULL,
    "amount" DECIMAL(18,3) NOT NULL,
    "currencyCode" TEXT NOT NULL,
    "walletId" TEXT NOT NULL,
    "commission" DECIMAL(18,3) NOT NULL DEFAULT 0,
    "level" TEXT NOT NULL,
    "countryId" TEXT,
    "warehouseId" TEXT,
    "storeId" TEXT,
    "itemId" TEXT,
    "method" TEXT NOT NULL,
    "percents" JSONB,
    "occurredOn" DATE NOT NULL,
    "note" TEXT,
    "source" TEXT NOT NULL DEFAULT 'ERP',
    "sourceRef" TEXT,
    "entryId" TEXT NOT NULL,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

CONSTRAINT "expense_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "expense_allocation" (
    "id" TEXT NOT NULL,
    "expenseId" TEXT NOT NULL,
    "month" TEXT NOT NULL,
    "level" TEXT NOT NULL,
    "nodeId" TEXT NOT NULL,
    "parentId" TEXT,
    "amountBase" DECIMAL(18,6) NOT NULL,
    "method" TEXT NOT NULL,
    "basisValue" DECIMAL(24,6),
    "basisTotal" DECIMAL(24,6),
    "fellBack" BOOLEAN NOT NULL DEFAULT false,

CONSTRAINT "expense_allocation_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "store_warehouse_link_warehouseId_idx" ON "store_warehouse_link"("warehouseId");

-- CreateIndex
CREATE UNIQUE INDEX "store_warehouse_link_storeId_warehouseId_key" ON "store_warehouse_link"("storeId", "warehouseId");

-- CreateIndex
CREATE UNIQUE INDEX "expense_entryId_key" ON "expense"("entryId");

-- CreateIndex
CREATE INDEX "expense_occurredOn_idx" ON "expense"("occurredOn");

-- CreateIndex
CREATE INDEX "expense_level_countryId_warehouseId_storeId_idx" ON "expense"("level", "countryId", "warehouseId", "storeId");

-- CreateIndex
CREATE UNIQUE INDEX "expense_source_sourceRef_key" ON "expense"("source", "sourceRef");

-- CreateIndex
CREATE INDEX "expense_allocation_expenseId_idx" ON "expense_allocation"("expenseId");

-- CreateIndex
CREATE INDEX "expense_allocation_month_level_nodeId_idx" ON "expense_allocation"("month", "level", "nodeId");

-- AddForeignKey
ALTER TABLE "store_warehouse_link" ADD CONSTRAINT "store_warehouse_link_warehouseId_fkey" FOREIGN KEY ("warehouseId") REFERENCES "warehouse"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- An expense is written once: voiding it is a reversing ledger entry, and it stays on the list, marked (ported rule: OMS expense-void).
CREATE OR REPLACE FUNCTION expense_is_write_once() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'an expense is written once: void it with a reason instead';
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER expense_write_once BEFORE UPDATE OR DELETE ON "expense"
  FOR EACH ROW EXECUTE FUNCTION expense_is_write_once();
