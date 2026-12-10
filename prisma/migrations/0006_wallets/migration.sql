-- CreateTable
CREATE TABLE "wallet" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "currencyCode" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "countryId" TEXT NOT NULL,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdById" TEXT,

CONSTRAINT "wallet_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "wallet_store_link" (
    "id" TEXT NOT NULL,
    "walletId" TEXT NOT NULL,
    "storeId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

CONSTRAINT "wallet_store_link_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "wallet_opening" (
    "id" TEXT NOT NULL,
    "walletId" TEXT NOT NULL,
    "countedAmount" DECIMAL(18,3) NOT NULL,
    "currencyCode" TEXT NOT NULL,
    "countedByName" TEXT NOT NULL,
    "countedAt" TIMESTAMP(3) NOT NULL,
    "note" TEXT,
    "recordedById" TEXT NOT NULL,
    "entryId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

CONSTRAINT "wallet_opening_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "wallet_transfer" (
    "id" TEXT NOT NULL,
    "number" TEXT NOT NULL,
    "fromWalletId" TEXT NOT NULL,
    "toWalletId" TEXT NOT NULL,
    "amountOut" DECIMAL(18,3) NOT NULL,
    "amountIn" DECIMAL(18,3) NOT NULL,
    "rate" DECIMAL(24,12) NOT NULL,
    "commission" DECIMAL(18,3) NOT NULL DEFAULT 0,
    "occurredOn" DATE NOT NULL,
    "note" TEXT,
    "entryId" TEXT NOT NULL,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

CONSTRAINT "wallet_transfer_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "daily_closing" (
    "id" TEXT NOT NULL,
    "walletId" TEXT NOT NULL,
    "day" DATE NOT NULL,
    "bookBalance" DECIMAL(18,3) NOT NULL,
    "countedBalance" DECIMAL(18,3) NOT NULL,
    "difference" DECIMAL(18,3) NOT NULL,
    "explanation" TEXT,
    "recordedById" TEXT NOT NULL,
    "approvedById" TEXT,
    "approvedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

CONSTRAINT "daily_closing_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "wallet_name_key" ON "wallet"("name");

-- CreateIndex
CREATE INDEX "wallet_store_link_storeId_idx" ON "wallet_store_link"("storeId");

-- CreateIndex
CREATE UNIQUE INDEX "wallet_store_link_walletId_storeId_key" ON "wallet_store_link"("walletId", "storeId");

-- CreateIndex
CREATE UNIQUE INDEX "wallet_opening_walletId_key" ON "wallet_opening"("walletId");

-- CreateIndex
CREATE UNIQUE INDEX "wallet_transfer_number_key" ON "wallet_transfer"("number");

-- CreateIndex
CREATE UNIQUE INDEX "wallet_transfer_entryId_key" ON "wallet_transfer"("entryId");

-- CreateIndex
CREATE INDEX "wallet_transfer_fromWalletId_idx" ON "wallet_transfer"("fromWalletId");

-- CreateIndex
CREATE INDEX "wallet_transfer_toWalletId_idx" ON "wallet_transfer"("toWalletId");

-- CreateIndex
CREATE UNIQUE INDEX "daily_closing_walletId_day_key" ON "daily_closing"("walletId", "day");

-- AddForeignKey
ALTER TABLE "wallet" ADD CONSTRAINT "wallet_countryId_fkey" FOREIGN KEY ("countryId") REFERENCES "country"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "wallet_store_link" ADD CONSTRAINT "wallet_store_link_walletId_fkey" FOREIGN KEY ("walletId") REFERENCES "wallet"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "wallet_opening" ADD CONSTRAINT "wallet_opening_walletId_fkey" FOREIGN KEY ("walletId") REFERENCES "wallet"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "daily_closing" ADD CONSTRAINT "daily_closing_walletId_fkey" FOREIGN KEY ("walletId") REFERENCES "wallet"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- The transfer number `T-000123` comes from a sequence (the prefix is a setting); a gap after a refused transfer is harmless, a repeat is impossible.
CREATE SEQUENCE "wallet_transfer_number_seq" START 1;

-- An opening count and a transfer are written once: a mistake is a reversing ledger entry (02 §5.1), never an edit (ported rule: OMS wallet-opening-count).
CREATE OR REPLACE FUNCTION wallet_doc_is_write_once() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'this wallet document is written once: reverse it with a new entry instead';
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER wallet_opening_write_once BEFORE UPDATE OR DELETE ON "wallet_opening"
  FOR EACH ROW EXECUTE FUNCTION wallet_doc_is_write_once();
CREATE TRIGGER wallet_transfer_write_once BEFORE UPDATE OR DELETE ON "wallet_transfer"
  FOR EACH ROW EXECUTE FUNCTION wallet_doc_is_write_once();
