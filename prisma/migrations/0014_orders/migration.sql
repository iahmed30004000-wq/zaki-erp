-- 0014_orders: the ERP side of the stock link (S13): the orders it has seen, the lots that left on them, and the documents waiting for the counter.
-- Additive only.

-- CreateTable
CREATE TABLE "order_ref" (
    "id" TEXT NOT NULL,
    "orderNumber" TEXT,
    "storeId" TEXT NOT NULL,
    "state" TEXT NOT NULL DEFAULT 'CONFIRMED',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "order_ref_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "order_line_ref" (
    "id" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "itemId" TEXT NOT NULL,
    "itemVariantId" TEXT,
    "warehouseId" TEXT NOT NULL,
    "pieces" INTEGER NOT NULL,
    "deliveredPieces" INTEGER,

    CONSTRAINT "order_line_ref_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ship_lot" (
    "id" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "orderItemId" TEXT NOT NULL,
    "itemId" TEXT NOT NULL,
    "itemVariantId" TEXT,
    "warehouseId" TEXT NOT NULL,
    "batchId" TEXT,
    "qty" DECIMAL(18,3) NOT NULL,
    "unitCostBase" DECIMAL(18,6),
    "valueBase" DECIMAL(18,6) NOT NULL DEFAULT 0,
    "state" TEXT NOT NULL DEFAULT 'SHIPPED',
    "eventKey" TEXT NOT NULL,
    "damageOrderId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ship_lot_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "counter_wait" (
    "id" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "docType" TEXT NOT NULL,
    "docId" TEXT NOT NULL,
    "number" TEXT,
    "call" TEXT NOT NULL,
    "args" JSONB NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'WAITING',
    "message" TEXT,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "counter_wait_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "order_ref_storeId_idx" ON "order_ref"("storeId");

-- CreateIndex
CREATE INDEX "order_line_ref_orderId_idx" ON "order_line_ref"("orderId");

-- CreateIndex
CREATE INDEX "ship_lot_orderId_idx" ON "ship_lot"("orderId");

-- CreateIndex
CREATE INDEX "ship_lot_orderItemId_state_idx" ON "ship_lot"("orderItemId", "state");

-- CreateIndex
CREATE INDEX "ship_lot_warehouseId_itemId_state_idx" ON "ship_lot"("warehouseId", "itemId", "state");

-- CreateIndex
CREATE INDEX "ship_lot_batchId_idx" ON "ship_lot"("batchId");

-- CreateIndex
CREATE UNIQUE INDEX "counter_wait_key_key" ON "counter_wait"("key");

-- CreateIndex
CREATE INDEX "counter_wait_status_idx" ON "counter_wait"("status");

-- AddForeignKey
ALTER TABLE "order_line_ref" ADD CONSTRAINT "order_line_ref_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "order_ref"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ship_lot" ADD CONSTRAINT "ship_lot_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "order_ref"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
