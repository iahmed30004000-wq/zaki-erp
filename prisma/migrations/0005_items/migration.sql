-- CreateTable
CREATE TABLE "item" (
    "id" TEXT NOT NULL,
    "sku" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "sourcing" TEXT NOT NULL,
    "unitId" TEXT NOT NULL,
    "categoryId" TEXT,
    "hasVariants" BOOLEAN NOT NULL DEFAULT false,
    "isTest" BOOLEAN NOT NULL DEFAULT false,
    "isSample" BOOLEAN NOT NULL DEFAULT false,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "item_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "item_variant" (
    "id" TEXT NOT NULL,
    "itemId" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "optionKey" TEXT NOT NULL,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "item_variant_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "item_unit" (
    "id" TEXT NOT NULL,
    "itemId" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "num" INTEGER NOT NULL,
    "den" INTEGER NOT NULL DEFAULT 1,
    "archivedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "item_unit_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "product_link" (
    "id" TEXT NOT NULL,
    "itemId" TEXT NOT NULL,
    "omsProductId" TEXT NOT NULL,
    "omsStoreId" TEXT NOT NULL,
    "linkedBy" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "product_link_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "variant_link" (
    "id" TEXT NOT NULL,
    "itemVariantId" TEXT NOT NULL,
    "omsVariantId" TEXT NOT NULL,

    CONSTRAINT "variant_link_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "component_use" (
    "id" TEXT NOT NULL,
    "materialItemId" TEXT NOT NULL,
    "productItemId" TEXT NOT NULL,

    CONSTRAINT "component_use_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "recipe" (
    "id" TEXT NOT NULL,
    "itemId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "isDefault" BOOLEAN NOT NULL DEFAULT false,
    "archivedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "recipe_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "recipe_version" (
    "id" TEXT NOT NULL,
    "recipeId" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "note" TEXT,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "recipe_version_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "recipe_line" (
    "id" TEXT NOT NULL,
    "versionId" TEXT NOT NULL,
    "materialItemId" TEXT NOT NULL,
    "position" INTEGER NOT NULL,
    "qtyPerUnit" DECIMAL(18,6) NOT NULL,
    "enteredQty" DECIMAL(18,6) NOT NULL,
    "enteredText" TEXT NOT NULL,
    "enteredUnitLabel" TEXT NOT NULL,

    CONSTRAINT "recipe_line_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "item_sku_key" ON "item"("sku");

-- CreateIndex
CREATE INDEX "item_kind_isActive_idx" ON "item"("kind", "isActive");

-- CreateIndex
CREATE UNIQUE INDEX "item_variant_itemId_optionKey_key" ON "item_variant"("itemId", "optionKey");

-- CreateIndex
CREATE UNIQUE INDEX "item_unit_itemId_label_key" ON "item_unit"("itemId", "label");

-- CreateIndex
CREATE UNIQUE INDEX "product_link_omsProductId_key" ON "product_link"("omsProductId");

-- CreateIndex
CREATE INDEX "product_link_itemId_idx" ON "product_link"("itemId");

-- CreateIndex
CREATE UNIQUE INDEX "variant_link_omsVariantId_key" ON "variant_link"("omsVariantId");

-- CreateIndex
CREATE UNIQUE INDEX "component_use_materialItemId_productItemId_key" ON "component_use"("materialItemId", "productItemId");

-- CreateIndex
CREATE INDEX "recipe_itemId_idx" ON "recipe"("itemId");

-- CreateIndex
CREATE UNIQUE INDEX "recipe_version_recipeId_version_key" ON "recipe_version"("recipeId", "version");

-- CreateIndex
CREATE UNIQUE INDEX "recipe_line_versionId_materialItemId_key" ON "recipe_line"("versionId", "materialItemId");

-- AddForeignKey
ALTER TABLE "item" ADD CONSTRAINT "item_unitId_fkey" FOREIGN KEY ("unitId") REFERENCES "unit"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "item" ADD CONSTRAINT "item_categoryId_fkey" FOREIGN KEY ("categoryId") REFERENCES "category"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "item_variant" ADD CONSTRAINT "item_variant_itemId_fkey" FOREIGN KEY ("itemId") REFERENCES "item"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "item_unit" ADD CONSTRAINT "item_unit_itemId_fkey" FOREIGN KEY ("itemId") REFERENCES "item"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "product_link" ADD CONSTRAINT "product_link_itemId_fkey" FOREIGN KEY ("itemId") REFERENCES "item"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "variant_link" ADD CONSTRAINT "variant_link_itemVariantId_fkey" FOREIGN KEY ("itemVariantId") REFERENCES "item_variant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "component_use" ADD CONSTRAINT "component_use_materialItemId_fkey" FOREIGN KEY ("materialItemId") REFERENCES "item"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "component_use" ADD CONSTRAINT "component_use_productItemId_fkey" FOREIGN KEY ("productItemId") REFERENCES "item"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "recipe" ADD CONSTRAINT "recipe_itemId_fkey" FOREIGN KEY ("itemId") REFERENCES "item"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "recipe_version" ADD CONSTRAINT "recipe_version_recipeId_fkey" FOREIGN KEY ("recipeId") REFERENCES "recipe"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "recipe_line" ADD CONSTRAINT "recipe_line_versionId_fkey" FOREIGN KEY ("versionId") REFERENCES "recipe_version"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- A recipe version and its lines are written once: a change is a new version, never an edit (02 §8, ported rule of Workspace recipes).
CREATE OR REPLACE FUNCTION recipe_is_write_once() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'recipe versions are written once: make a new version instead';
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER recipe_version_write_once BEFORE UPDATE OR DELETE ON "recipe_version"
  FOR EACH ROW EXECUTE FUNCTION recipe_is_write_once();
CREATE TRIGGER recipe_line_write_once BEFORE UPDATE OR DELETE ON "recipe_line"
  FOR EACH ROW EXECUTE FUNCTION recipe_is_write_once();
