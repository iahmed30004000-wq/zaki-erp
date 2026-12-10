-- CreateTable
CREATE TABLE "country" (
    "id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "currencyCode" TEXT NOT NULL,
    "minorUnit" INTEGER NOT NULL,
    "timezone" TEXT NOT NULL,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "country_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "warehouse" (
    "id" TEXT NOT NULL,
    "countryId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "place" TEXT,
    "keeperUserId" TEXT,
    "keeperName" TEXT,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "warehouse_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "unit" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "baseUnitId" TEXT,
    "factor" DECIMAL(18,6),
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "unit_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "category" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "category_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "supplier" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "contact" TEXT,
    "countryId" TEXT,
    "note" TEXT,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "supplier_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "cost_type" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "sortOrder" INTEGER NOT NULL,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "cost_type_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "expense_type" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "group" TEXT NOT NULL,
    "defaultLevel" TEXT NOT NULL,
    "defaultSplit" TEXT NOT NULL,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "expense_type_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "country_code_key" ON "country"("code");

-- CreateIndex
CREATE UNIQUE INDEX "country_name_key" ON "country"("name");

-- CreateIndex
CREATE UNIQUE INDEX "warehouse_countryId_name_key" ON "warehouse"("countryId", "name");

-- CreateIndex
CREATE UNIQUE INDEX "unit_name_key" ON "unit"("name");

-- CreateIndex
CREATE UNIQUE INDEX "category_name_kind_key" ON "category"("name", "kind");

-- CreateIndex
CREATE UNIQUE INDEX "supplier_name_key" ON "supplier"("name");

-- CreateIndex
CREATE UNIQUE INDEX "cost_type_name_key" ON "cost_type"("name");

-- CreateIndex
CREATE UNIQUE INDEX "expense_type_name_key" ON "expense_type"("name");

-- AddForeignKey
ALTER TABLE "warehouse" ADD CONSTRAINT "warehouse_countryId_fkey" FOREIGN KEY ("countryId") REFERENCES "country"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "unit" ADD CONSTRAINT "unit_baseUnitId_fkey" FOREIGN KEY ("baseUnitId") REFERENCES "unit"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "supplier" ADD CONSTRAINT "supplier_countryId_fkey" FOREIGN KEY ("countryId") REFERENCES "country"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Labelled defaults (02 §6, 01-analysis §7): every row is data the owner edits or stops. Inserted once, never re-created.
-- Units: «لتر = 1000 مل», «كغ = 1000 غرام» are one-level conversions.
INSERT INTO "unit" ("id", "name") VALUES (gen_random_uuid()::text, 'عدد'), (gen_random_uuid()::text, 'مل'), (gen_random_uuid()::text, 'غرام'), (gen_random_uuid()::text, 'واط');
INSERT INTO "unit" ("id", "name", "baseUnitId", "factor") SELECT gen_random_uuid()::text, 'لتر', "id", 1000 FROM "unit" WHERE "name" = 'مل';
INSERT INTO "unit" ("id", "name", "baseUnitId", "factor") SELECT gen_random_uuid()::text, 'كغ', "id", 1000 FROM "unit" WHERE "name" = 'غرام';

-- Batch cost types, in the order the owner reads them.
INSERT INTO "cost_type" ("id", "name", "sortOrder") VALUES
  (gen_random_uuid()::text, 'مواد خام', 1),
  (gen_random_uuid()::text, 'تصنيع', 2),
  (gen_random_uuid()::text, 'تغليف', 3),
  (gen_random_uuid()::text, 'عبوات', 4),
  (gen_random_uuid()::text, 'ستيكر', 5),
  (gen_random_uuid()::text, 'كراتين', 6),
  (gen_random_uuid()::text, 'شحن', 7),
  (gen_random_uuid()::text, 'توصيل', 8),
  (gen_random_uuid()::text, 'جمرك', 9),
  (gen_random_uuid()::text, 'نقل داخلي', 10),
  (gen_random_uuid()::text, 'أخرى', 11);

-- Expense types (01-analysis §7) with a default level and split each; the owner changes any of them. No tax, VAT, government-fee or zakat type.
INSERT INTO "expense_type" ("id", "name", "group", "defaultLevel", "defaultSplit") VALUES
  (gen_random_uuid()::text, 'رواتب', 'الناس', 'COUNTRY', 'BY_ORDERS'),
  (gen_random_uuid()::text, 'رواتب — تأكيد', 'الناس', 'COUNTRY', 'BY_ORDERS'),
  (gen_random_uuid()::text, 'رواتب — متابعة', 'الناس', 'COUNTRY', 'BY_ORDERS'),
  (gen_random_uuid()::text, 'رواتب — تجهيز', 'الناس', 'COUNTRY', 'BY_ORDERS'),
  (gen_random_uuid()::text, 'رواتب — شحن', 'الناس', 'COUNTRY', 'BY_ORDERS'),
  (gen_random_uuid()::text, 'رواتب — محاسبة', 'الناس', 'GENERAL', 'EQUAL'),
  (gen_random_uuid()::text, 'رواتب — إشراف', 'الناس', 'COUNTRY', 'BY_ORDERS'),
  (gen_random_uuid()::text, 'عمولات موظفين', 'الناس', 'COUNTRY', 'BY_ORDERS'),
  (gen_random_uuid()::text, 'حوافز', 'الناس', 'COUNTRY', 'BY_ORDERS'),
  (gen_random_uuid()::text, 'أمين مستودع', 'الناس', 'WAREHOUSE', 'BY_ORDERS'),
  (gen_random_uuid()::text, 'مندوبين', 'الناس', 'COUNTRY', 'BY_ORDERS'),
  (gen_random_uuid()::text, 'مشرف بلد', 'الناس', 'COUNTRY', 'BY_ORDERS'),
  (gen_random_uuid()::text, 'موظف لكل البلدان', 'الناس', 'GENERAL', 'EQUAL'),
  (gen_random_uuid()::text, 'صرف إعلانات', 'الإعلانات', 'STORE', 'BY_SALES'),
  (gen_random_uuid()::text, 'عمولة شحن الحسابات الإعلانية', 'الإعلانات', 'COUNTRY', 'BY_SALES'),
  (gen_random_uuid()::text, 'إعلانات منتجات تجريبية', 'الإعلانات', 'STORE', 'BY_SALES'),
  (gen_random_uuid()::text, 'تصوير ومحتوى', 'الإعلانات', 'STORE', 'BY_SALES'),
  (gen_random_uuid()::text, 'مؤثرين', 'الإعلانات', 'STORE', 'BY_SALES'),
  (gen_random_uuid()::text, 'ذكاء اصطناعي', 'الاشتراكات والأنظمة', 'GENERAL', 'EQUAL'),
  (gen_random_uuid()::text, 'سيرفرات واستضافة', 'الاشتراكات والأنظمة', 'GENERAL', 'EQUAL'),
  (gen_random_uuid()::text, 'دومينات', 'الاشتراكات والأنظمة', 'GENERAL', 'EQUAL'),
  (gen_random_uuid()::text, 'واتساب (ربط برمجي)', 'الاشتراكات والأنظمة', 'COUNTRY', 'BY_ORDERS'),
  (gen_random_uuid()::text, 'برامج وأدوات', 'الاشتراكات والأنظمة', 'GENERAL', 'EQUAL'),
  (gen_random_uuid()::text, 'رسائل نصية', 'الاشتراكات والأنظمة', 'COUNTRY', 'BY_ORDERS'),
  (gen_random_uuid()::text, 'إيجار مكتب', 'المكان', 'GENERAL', 'EQUAL'),
  (gen_random_uuid()::text, 'إيجار مخزن', 'المكان', 'WAREHOUSE', 'BY_ORDERS'),
  (gen_random_uuid()::text, 'كهربا ومي وإنترنت', 'المكان', 'WAREHOUSE', 'BY_ORDERS'),
  (gen_random_uuid()::text, 'صيانة', 'المكان', 'WAREHOUSE', 'BY_ORDERS'),
  (gen_random_uuid()::text, 'مستلزمات مكتب', 'المكان', 'GENERAL', 'EQUAL'),
  (gen_random_uuid()::text, 'رسوم بنوك', 'البنوك والتحويل', 'GENERAL', 'EQUAL'),
  (gen_random_uuid()::text, 'عمولات تحويل', 'البنوك والتحويل', 'GENERAL', 'EQUAL'),
  (gen_random_uuid()::text, 'صرافة', 'البنوك والتحويل', 'GENERAL', 'EQUAL'),
  (gen_random_uuid()::text, 'عمولات محافظ إلكترونية', 'البنوك والتحويل', 'GENERAL', 'EQUAL'),
  (gen_random_uuid()::text, 'أجور مرتجع', 'الشحن', 'COUNTRY', 'BY_ORDERS'),
  (gen_random_uuid()::text, 'نقل داخلي عام', 'الشحن', 'WAREHOUSE', 'BY_ORDERS'),
  (gen_random_uuid()::text, 'تغليف عام', 'الشحن', 'WAREHOUSE', 'BY_ORDERS'),
  (gen_random_uuid()::text, 'عيّنات وهدايا', 'البضاعة', 'STORE', 'BY_SALES'),
  (gen_random_uuid()::text, 'هدر وتالف', 'البضاعة', 'WAREHOUSE', 'BY_SALES'),
  (gen_random_uuid()::text, 'فرق جرد', 'البضاعة', 'WAREHOUSE', 'BY_SALES'),
  (gen_random_uuid()::text, 'فرق تحصيل', 'البضاعة', 'STORE', 'BY_SALES'),
  (gen_random_uuid()::text, 'تراخيص', 'رسمي وإداري', 'GENERAL', 'EQUAL'),
  (gen_random_uuid()::text, 'استشارات', 'رسمي وإداري', 'GENERAL', 'EQUAL'),
  (gen_random_uuid()::text, 'سفر وتنقلات', 'أخرى', 'GENERAL', 'EQUAL'),
  (gen_random_uuid()::text, 'ضيافة', 'أخرى', 'GENERAL', 'EQUAL'),
  (gen_random_uuid()::text, 'أخرى', 'أخرى', 'GENERAL', 'EQUAL');
