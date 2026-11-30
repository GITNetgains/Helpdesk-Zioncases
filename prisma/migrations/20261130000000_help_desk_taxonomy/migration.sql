-- The store's ticket classification, editable in Settings › Categories.
CREATE TABLE "HelpDeskTaxonomyItem" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "shop" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "parent" TEXT NOT NULL DEFAULT '',
    "label" TEXT NOT NULL,
    "description" TEXT NOT NULL DEFAULT '',
    "team" TEXT NOT NULL DEFAULT '',
    "position" INTEGER NOT NULL DEFAULT 0,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "starter" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL
);

-- CreateIndex
CREATE INDEX "HelpDeskTaxonomyItem_shop_idx" ON "HelpDeskTaxonomyItem"("shop");

-- CreateIndex
CREATE UNIQUE INDEX "HelpDeskTaxonomyItem_shop_kind_parent_key_key" ON "HelpDeskTaxonomyItem"("shop", "kind", "parent", "key");
