-- CreateTable
CREATE TABLE "system_link" (
    "id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "sortOrder" INTEGER NOT NULL,
    "ready" BOOLEAN NOT NULL DEFAULT false,
    "enabled" BOOLEAN NOT NULL DEFAULT false,
    "standIn" BOOLEAN NOT NULL DEFAULT false,
    "lastSuccessAt" TIMESTAMP(3),
    "failingSince" TIMESTAMP(3),
    "lastError" TEXT,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "system_link_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "inbox" (
    "id" TEXT NOT NULL,
    "source" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "seq" BIGINT,
    "type" TEXT NOT NULL,
    "data" JSONB NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "error" TEXT,
    "receivedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "processedAt" TIMESTAMP(3),

    CONSTRAINT "inbox_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "cursor" (
    "source" TEXT NOT NULL,
    "lastSeq" BIGINT NOT NULL DEFAULT 0,
    "latestSeq" BIGINT NOT NULL DEFAULT 0,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "cursor_pkey" PRIMARY KEY ("source")
);

-- CreateTable
CREATE TABLE "outbox" (
    "id" TEXT NOT NULL,
    "target" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "method" TEXT NOT NULL,
    "path" TEXT NOT NULL,
    "body" JSONB NOT NULL,
    "orderingKey" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "nextAttemptAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastError" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deliveredAt" TIMESTAMP(3),

    CONSTRAINT "outbox_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "store_mirror" (
    "id" TEXT NOT NULL,
    "source" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "countryId" TEXT,
    "currencyCode" TEXT NOT NULL,
    "isTest" BOOLEAN NOT NULL DEFAULT false,
    "status" TEXT NOT NULL,
    "isSample" BOOLEAN NOT NULL DEFAULT false,
    "lastSeenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "store_mirror_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "registry_snapshot" (
    "source" TEXT NOT NULL,
    "data" JSONB NOT NULL,
    "fetchedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "registry_snapshot_pkey" PRIMARY KEY ("source")
);

-- CreateIndex
CREATE UNIQUE INDEX "system_link_code_key" ON "system_link"("code");
CREATE UNIQUE INDEX "inbox_source_key_key" ON "inbox"("source", "key");
CREATE UNIQUE INDEX "inbox_source_seq_key" ON "inbox"("source", "seq");
CREATE INDEX "inbox_source_status_seq_idx" ON "inbox"("source", "status", "seq");
CREATE UNIQUE INDEX "outbox_target_key_key" ON "outbox"("target", "key");
CREATE INDEX "outbox_target_status_nextAttemptAt_idx" ON "outbox"("target", "status", "nextAttemptAt");
CREATE INDEX "store_mirror_source_idx" ON "store_mirror"("source");

-- The inbox is a log of what arrived: a row is never deleted and its content never changes (only its processing state).
CREATE OR REPLACE FUNCTION inbox_content_is_final() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'inbox rows are never deleted';
  END IF;
  IF NEW."source" IS DISTINCT FROM OLD."source" OR NEW."key" IS DISTINCT FROM OLD."key"
     OR NEW."seq" IS DISTINCT FROM OLD."seq" OR NEW."type" IS DISTINCT FROM OLD."type"
     OR NEW."data"::text IS DISTINCT FROM OLD."data"::text THEN
    RAISE EXCEPTION 'inbox content is final: only its processing state changes';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER inbox_content_is_final BEFORE UPDATE OR DELETE ON "inbox"
  FOR EACH ROW EXECUTE FUNCTION inbox_content_is_final();

-- The cards of «الربط»: names are the owner's own words and he edits them; only the order system's link is built in S03.
INSERT INTO "system_link" ("id", "code", "name", "sortOrder", "ready", "updatedAt") VALUES
  ('link-oms',       'OMS',       'مدير الطلبات', 1, true,  CURRENT_TIMESTAMP),
  ('link-workspace', 'WORKSPACE', 'مدير المهمات', 2, false, CURRENT_TIMESTAMP),
  ('link-replies',   'REPLIES',   'مدير الردود',  3, false, CURRENT_TIMESTAMP),
  ('link-team',      'TEAM',      'تيم ذكي',      4, false, CURRENT_TIMESTAMP),
  ('link-command',   'COMMAND',   'مركز القيادة', 5, false, CURRENT_TIMESTAMP),
  ('link-studio',    'STUDIO',    'استوديو المحتوى', 6, false, CURRENT_TIMESTAMP),
  ('link-trend',     'TREND',     'متابعة الترند', 7, false, CURRENT_TIMESTAMP),
  ('link-clipper',   'CLIPPER',   'مقصّ المقاطع', 8, false, CURRENT_TIMESTAMP),
  ('link-automation','AUTOMATION', 'الأتمتة', 9, false, CURRENT_TIMESTAMP);
