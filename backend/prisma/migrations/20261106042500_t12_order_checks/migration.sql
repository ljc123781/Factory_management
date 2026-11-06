-- Business invariants that Prisma cannot express in the schema.
ALTER TABLE "OrderItem"
  ADD CONSTRAINT "OrderItem_quantity_positive" CHECK ("quantity" > 0);

ALTER TABLE "OrderItem"
  ADD CONSTRAINT "OrderItem_unit_price_nonnegative" CHECK ("unitPriceCents" >= 0);
