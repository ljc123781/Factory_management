-- CreateEnum
CREATE TYPE "InventoryKind" AS ENUM ('PART', 'PRODUCT');

-- CreateTable
CREATE TABLE "PartInventory" (
    "id" TEXT NOT NULL,
    "partId" TEXT NOT NULL,
    "quantity" INTEGER NOT NULL DEFAULT 0,
    "version" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PartInventory_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ProductInventory" (
    "id" TEXT NOT NULL,
    "productKey" TEXT NOT NULL,
    "productName" TEXT NOT NULL,
    "productSpec" TEXT NOT NULL DEFAULT '',
    "sourceOrderId" TEXT,
    "quantity" INTEGER NOT NULL DEFAULT 0,
    "version" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ProductInventory_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "InventoryLog" (
    "id" TEXT NOT NULL,
    "kind" "InventoryKind" NOT NULL,
    "partInventoryId" TEXT,
    "productInventoryId" TEXT,
    "partId" TEXT,
    "productKey" TEXT,
    "productName" TEXT NOT NULL,
    "productSpec" TEXT NOT NULL DEFAULT '',
    "sourceOrderId" TEXT,
    "before" INTEGER NOT NULL,
    "delta" INTEGER NOT NULL,
    "after" INTEGER NOT NULL,
    "reason" TEXT NOT NULL,
    "actorId" TEXT NOT NULL,
    "actorRole" "Role" NOT NULL,
    "idempotencyKey" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "InventoryLog_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "PartInventory_partId_key" ON "PartInventory"("partId");

-- CreateIndex
CREATE INDEX "PartInventory_quantity_idx" ON "PartInventory"("quantity");

-- CreateIndex
CREATE UNIQUE INDEX "ProductInventory_productKey_key" ON "ProductInventory"("productKey");

-- CreateIndex
CREATE INDEX "ProductInventory_productName_idx" ON "ProductInventory"("productName");

-- CreateIndex
CREATE INDEX "ProductInventory_quantity_idx" ON "ProductInventory"("quantity");

-- CreateIndex
CREATE INDEX "ProductInventory_sourceOrderId_idx" ON "ProductInventory"("sourceOrderId");

-- CreateIndex
CREATE INDEX "InventoryLog_kind_createdAt_idx" ON "InventoryLog"("kind", "createdAt");

-- CreateIndex
CREATE INDEX "InventoryLog_partInventoryId_createdAt_idx" ON "InventoryLog"("partInventoryId", "createdAt");

-- CreateIndex
CREATE INDEX "InventoryLog_productInventoryId_createdAt_idx" ON "InventoryLog"("productInventoryId", "createdAt");

-- CreateIndex
CREATE INDEX "InventoryLog_partId_createdAt_idx" ON "InventoryLog"("partId", "createdAt");

-- CreateIndex
CREATE INDEX "InventoryLog_idempotencyKey_idx" ON "InventoryLog"("idempotencyKey");

-- AddForeignKey
ALTER TABLE "PartInventory" ADD CONSTRAINT "PartInventory_partId_fkey" FOREIGN KEY ("partId") REFERENCES "Part"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProductInventory" ADD CONSTRAINT "ProductInventory_sourceOrderId_fkey" FOREIGN KEY ("sourceOrderId") REFERENCES "Order"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "InventoryLog" ADD CONSTRAINT "InventoryLog_partInventoryId_fkey" FOREIGN KEY ("partInventoryId") REFERENCES "PartInventory"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "InventoryLog" ADD CONSTRAINT "InventoryLog_productInventoryId_fkey" FOREIGN KEY ("productInventoryId") REFERENCES "ProductInventory"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "InventoryLog" ADD CONSTRAINT "InventoryLog_partId_fkey" FOREIGN KEY ("partId") REFERENCES "Part"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "InventoryLog" ADD CONSTRAINT "InventoryLog_actorId_fkey" FOREIGN KEY ("actorId") REFERENCES "AdminUser"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
