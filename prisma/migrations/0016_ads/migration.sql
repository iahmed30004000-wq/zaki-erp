-- 0016_ads: ads (S15): the days of spend waiting for the owner's approval, the top-ups of ad accounts, what a campaign sells, which wallet an ad account is, and the commission spread. Additive only.

-- CreateTable
CREATE TABLE "ad_spend_day" (
    "id" TEXT NOT NULL,
    "day" DATE NOT NULL,
    "campaignRef" TEXT NOT NULL,
    "adAccountRef" TEXT,
    "storeId" TEXT,
    "omsProductId" TEXT,
    "itemId" TEXT,
    "currencyCode" TEXT NOT NULL,
    "amount" DECIMAL(18,3) NOT NULL,
    "source" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "rejectReason" TEXT,
    "walletId" TEXT,
    "expenseId" TEXT,
    "note" TEXT,
    "decidedById" TEXT,
    "decidedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ad_spend_day_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ad_top_up" (
    "id" TEXT NOT NULL,
    "number" TEXT NOT NULL,
    "transferId" TEXT NOT NULL,
    "fromWalletId" TEXT NOT NULL,
    "adWalletId" TEXT NOT NULL,
    "amount" DECIMAL(18,3) NOT NULL,
    "currencyCode" TEXT NOT NULL,
    "commission" DECIMAL(18,3) NOT NULL DEFAULT 0,
    "occurredOn" DATE NOT NULL,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ad_top_up_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ad_campaign_map" (
    "id" TEXT NOT NULL,
    "campaignRef" TEXT NOT NULL,
    "itemId" TEXT NOT NULL,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ad_campaign_map_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ad_account_link" (
    "id" TEXT NOT NULL,
    "adAccountRef" TEXT NOT NULL,
    "walletId" TEXT NOT NULL,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ad_account_link_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ad_commission_share" (
    "id" TEXT NOT NULL,
    "month" TEXT NOT NULL,
    "adWalletId" TEXT NOT NULL,
    "spendDayId" TEXT NOT NULL,
    "itemId" TEXT,
    "storeId" TEXT,
    "countryId" TEXT,
    "amountBase" DECIMAL(18,6) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ad_commission_share_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ad_spend_day_status_day_idx" ON "ad_spend_day"("status", "day");

-- CreateIndex
CREATE INDEX "ad_spend_day_walletId_day_idx" ON "ad_spend_day"("walletId", "day");

-- CreateIndex
CREATE UNIQUE INDEX "ad_spend_day_source_campaignRef_day_key" ON "ad_spend_day"("source", "campaignRef", "day");

-- CreateIndex
CREATE UNIQUE INDEX "ad_top_up_number_key" ON "ad_top_up"("number");

-- CreateIndex
CREATE UNIQUE INDEX "ad_top_up_transferId_key" ON "ad_top_up"("transferId");

-- CreateIndex
CREATE INDEX "ad_top_up_adWalletId_occurredOn_idx" ON "ad_top_up"("adWalletId", "occurredOn");

-- CreateIndex
CREATE UNIQUE INDEX "ad_campaign_map_campaignRef_key" ON "ad_campaign_map"("campaignRef");

-- CreateIndex
CREATE UNIQUE INDEX "ad_account_link_adAccountRef_key" ON "ad_account_link"("adAccountRef");

-- CreateIndex
CREATE INDEX "ad_commission_share_month_adWalletId_idx" ON "ad_commission_share"("month", "adWalletId");
