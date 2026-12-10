-- S18: the draft of an approved money request, the alert level of an item, and the restock date last told to the order system. Additive only.
CREATE TABLE "expense_draft" (
    "id" TEXT NOT NULL,
    "requestId" TEXT NOT NULL,
    "purpose" TEXT NOT NULL,
    "amountMinor" DECIMAL(24,0) NOT NULL,
    "currencyCode" TEXT NOT NULL,
    "box" TEXT NOT NULL DEFAULT '',
    "decidedAt" TIMESTAMP(3) NOT NULL,
    "walletId" TEXT,
    "status" TEXT NOT NULL DEFAULT 'OPEN',
    "expenseId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "savedAt" TIMESTAMP(3),
    "savedById" TEXT,

    CONSTRAINT "expense_draft_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "item_alert" (
    "itemId" TEXT NOT NULL,
    "level" DECIMAL(18,3) NOT NULL,
    "taskOpenAt" TIMESTAMP(3),
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "item_alert_pkey" PRIMARY KEY ("itemId")
);

CREATE TABLE "restock_mark" (
    "itemId" TEXT NOT NULL,
    "expectedOn" DATE,
    "expectedQty" DECIMAL(18,3),
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "restock_mark_pkey" PRIMARY KEY ("itemId")
);

CREATE UNIQUE INDEX "expense_draft_requestId_key" ON "expense_draft"("requestId");
CREATE UNIQUE INDEX "expense_draft_expenseId_key" ON "expense_draft"("expenseId");
CREATE INDEX "expense_draft_status_createdAt_idx" ON "expense_draft"("status", "createdAt");
