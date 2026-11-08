-- Stock quantities can never go negative; the API also guards this atomically,
-- but the constraint protects against future code paths and manual SQL.
ALTER TABLE "PartInventory"
  ADD CONSTRAINT "PartInventory_quantity_nonnegative" CHECK ("quantity" >= 0);

ALTER TABLE "ProductInventory"
  ADD CONSTRAINT "ProductInventory_quantity_nonnegative" CHECK ("quantity" >= 0);

-- Every ledger row must identify exactly one stock row, carry a non-zero
-- movement, and keep its arithmetic internally consistent.
ALTER TABLE "InventoryLog"
  ADD CONSTRAINT "InventoryLog_delta_nonzero" CHECK ("delta" <> 0);

ALTER TABLE "InventoryLog"
  ADD CONSTRAINT "InventoryLog_before_plus_delta_equals_after"
  CHECK ("before" + "delta" = "after");

ALTER TABLE "InventoryLog"
  ADD CONSTRAINT "InventoryLog_single_owner"
  CHECK (
    ("kind" = 'PART' AND "partInventoryId" IS NOT NULL AND "productInventoryId" IS NULL)
    OR
    ("kind" = 'PRODUCT' AND "productInventoryId" IS NOT NULL AND "partInventoryId" IS NULL)
  );

ALTER TABLE "InventoryLog"
  ADD CONSTRAINT "InventoryLog_reason_not_blank" CHECK (btrim("reason") <> '');
