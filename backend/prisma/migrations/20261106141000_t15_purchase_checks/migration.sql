-- 采购数量必须为正整数，采购单价必须为非负整数分。
-- Prisma 不声明 CHECK，这里与订单明细保持同样的数据库级兜底。
ALTER TABLE "PurchaseItem"
  ADD CONSTRAINT "PurchaseItem_quantity_positive" CHECK ("quantity" > 0);

ALTER TABLE "PurchaseItem"
  ADD CONSTRAINT "PurchaseItem_unit_price_nonnegative" CHECK ("unitPriceCents" >= 0);
