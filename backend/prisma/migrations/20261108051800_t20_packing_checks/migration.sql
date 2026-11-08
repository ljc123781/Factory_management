-- Hand-written check constraint (Prisma schema cannot express CHECK constraints).
ALTER TABLE "PackingRecord"
  ADD CONSTRAINT "PackingRecord_quantity_positive" CHECK ("quantity" > 0);
