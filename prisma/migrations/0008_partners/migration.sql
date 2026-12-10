-- CreateTable
CREATE TABLE "partner" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "sharePercent" DECIMAL(5,2) NOT NULL,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "sortOrder" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "partner_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "partner_move" (
    "id" TEXT NOT NULL,
    "partnerId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "walletId" TEXT NOT NULL,
    "amount" DECIMAL(18,3) NOT NULL,
    "currencyCode" TEXT NOT NULL,
    "rate" DECIMAL(24,12) NOT NULL,
    "amountBase" DECIMAL(18,6) NOT NULL,
    "storeId" TEXT,
    "countryId" TEXT,
    "occurredOn" DATE NOT NULL,
    "note" TEXT,
    "entryId" TEXT NOT NULL,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "partner_move_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "partner_name_key" ON "partner"("name");

-- CreateIndex
CREATE UNIQUE INDEX "partner_move_entryId_key" ON "partner_move"("entryId");

-- CreateIndex
CREATE INDEX "partner_move_partnerId_occurredOn_idx" ON "partner_move"("partnerId", "occurredOn");

-- A partner's draw or injection is written once: undoing it is a reversing ledger entry and the row stays, marked (ported rule: OMS partner-withdrawals).
CREATE OR REPLACE FUNCTION partner_move_is_write_once() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'a partner move is written once: reverse it with a reason instead';
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER partner_move_write_once BEFORE UPDATE OR DELETE ON "partner_move"
  FOR EACH ROW EXECUTE FUNCTION partner_move_is_write_once();
