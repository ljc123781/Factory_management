-- CreateTable
CREATE TABLE "Arrival" (
    "id" TEXT NOT NULL,
    "purchaseItemId" TEXT NOT NULL,
    "quantity" INTEGER NOT NULL,
    "arrivedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "remark" TEXT,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Arrival_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Arrival_purchaseItemId_arrivedAt_idx" ON "Arrival"("purchaseItemId", "arrivedAt");

-- CreateIndex
CREATE INDEX "Arrival_createdById_idx" ON "Arrival"("createdById");

-- AddForeignKey
ALTER TABLE "Arrival" ADD CONSTRAINT "Arrival_purchaseItemId_fkey" FOREIGN KEY ("purchaseItemId") REFERENCES "PurchaseItem"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Arrival" ADD CONSTRAINT "Arrival_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "AdminUser"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
