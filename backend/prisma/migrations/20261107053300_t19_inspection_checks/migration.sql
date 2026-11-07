-- Hand-written constraints that Prisma schema cannot express.
ALTER TABLE "Inspection"
  ADD CONSTRAINT "Inspection_quantity_positive" CHECK ("quantity" > 0),
  ADD CONSTRAINT "Inspection_passed_nonnegative" CHECK ("passedQuantity" >= 0),
  ADD CONSTRAINT "Inspection_passed_not_above_quantity" CHECK ("passedQuantity" <= "quantity");

ALTER TABLE "InspectionResult"
  ADD CONSTRAINT "InspectionResult_inspected_positive" CHECK ("inspectedQuantity" > 0),
  ADD CONSTRAINT "InspectionResult_qualified_nonnegative" CHECK ("qualifiedQuantity" >= 0),
  ADD CONSTRAINT "InspectionResult_unqualified_nonnegative" CHECK ("unqualifiedQuantity" >= 0),
  ADD CONSTRAINT "InspectionResult_quantities_sum" CHECK ("qualifiedQuantity" + "unqualifiedQuantity" = "inspectedQuantity");
