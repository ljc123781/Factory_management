-- Prisma cannot express CHECK constraints in the schema, so these are kept as an
-- explicit migration. Quantities are positive; a process price is non-negative.
ALTER TABLE "ProductionOrder"
  ADD CONSTRAINT "ProductionOrder_quantity_positive" CHECK ("quantity" > 0);

ALTER TABLE "ProductionOrder"
  ADD CONSTRAINT "ProductionOrder_unit_price_nonnegative" CHECK ("processUnitPriceCents" >= 0);

ALTER TABLE "ProductionFeedback"
  ADD CONSTRAINT "ProductionFeedback_quantity_positive" CHECK ("quantity" > 0);
