-- AlterTable
ALTER TABLE "order_ref" ADD COLUMN     "countryId" TEXT,
ADD COLUMN     "currencyCode" TEXT,
ADD COLUMN     "deliveryFee" DECIMAL(18,3),
ADD COLUMN     "total" DECIMAL(18,3);

-- CreateTable
CREATE TABLE "capital_snapshot" (
    "id" TEXT NOT NULL,
    "day" DATE NOT NULL,
    "capital" DECIMAL(18,6) NOT NULL,
    "ledgerBase" DECIMAL(18,6) NOT NULL,
    "rows" JSONB NOT NULL,
    "outside" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "capital_snapshot_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "integrity_check" (
    "id" TEXT NOT NULL,
    "day" DATE NOT NULL,
    "ok" BOOLEAN NOT NULL,
    "problems" JSONB NOT NULL,
    "figures" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "integrity_check_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "capital_snapshot_day_key" ON "capital_snapshot"("day");

-- CreateIndex
CREATE INDEX "integrity_check_day_idx" ON "integrity_check"("day");

-- A night is written once: the capital of a past day is a witness for the nightly proof, never rewritten.
CREATE OR REPLACE FUNCTION capital_snapshot_is_final() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'a night of capital is final: it is never changed or deleted';
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER capital_snapshot_final BEFORE UPDATE OR DELETE ON "capital_snapshot"
  FOR EACH ROW EXECUTE FUNCTION capital_snapshot_is_final();
CREATE TRIGGER integrity_check_final BEFORE UPDATE OR DELETE ON "integrity_check"
  FOR EACH ROW EXECUTE FUNCTION capital_snapshot_is_final();

