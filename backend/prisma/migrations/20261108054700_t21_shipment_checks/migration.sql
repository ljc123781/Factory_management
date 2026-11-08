ALTER TABLE "Shipment" ADD CONSTRAINT "Shipment_quantity_positive" CHECK ("quantity" > 0);
