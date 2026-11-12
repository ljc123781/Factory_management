-- CreateTable
CREATE TABLE "ExceptionReport" (
    "id" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "orderNo" TEXT NOT NULL,
    "customerName" TEXT NOT NULL,
    "productionOrderId" TEXT,
    "productName" TEXT,
    "processName" TEXT,
    "productionDepartmentName" TEXT,
    "description" TEXT NOT NULL,
    "reporterId" TEXT NOT NULL,
    "reporterName" TEXT NOT NULL,
    "reporterEmail" TEXT NOT NULL,
    "reporterRole" "Role" NOT NULL,
    "reporterDepartmentName" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ExceptionReport_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ExceptionReport_orderId_createdAt_idx" ON "ExceptionReport"("orderId", "createdAt");

-- CreateIndex
CREATE INDEX "ExceptionReport_reporterId_createdAt_idx" ON "ExceptionReport"("reporterId", "createdAt");

-- CreateIndex
CREATE INDEX "ExceptionReport_productionOrderId_idx" ON "ExceptionReport"("productionOrderId");

-- CreateIndex
CREATE INDEX "ExceptionReport_createdAt_id_idx" ON "ExceptionReport"("createdAt", "id");

-- AddForeignKey
ALTER TABLE "ExceptionReport" ADD CONSTRAINT "ExceptionReport_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "Order"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ExceptionReport" ADD CONSTRAINT "ExceptionReport_productionOrderId_fkey" FOREIGN KEY ("productionOrderId") REFERENCES "ProductionOrder"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ExceptionReport" ADD CONSTRAINT "ExceptionReport_reporterId_fkey" FOREIGN KEY ("reporterId") REFERENCES "AdminUser"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
