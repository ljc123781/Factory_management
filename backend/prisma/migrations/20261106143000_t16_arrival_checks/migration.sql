-- Positive arrival quantity is a business invariant. Prisma cannot express
-- CHECK constraints in the schema, so it is added explicitly for both databases.
ALTER TABLE "Arrival"
  ADD CONSTRAINT "Arrival_quantity_positive" CHECK ("quantity" > 0);
