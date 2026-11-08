export interface ShipmentRecord {
  id: string;
  quantity: number;
  remark: string | null;
  shippedAt: string;
  shippedBy: { id: string; name: string };
}

export interface ShipmentSummaryItem {
  orderItemId: string;
  productCode: string;
  productName: string;
  productSpec: string;
  orderedQuantity: number;
  packedQuantity: number;
  shippedQuantity: number;
  remainingToShip: number;
}

export interface ShipmentSummary {
  orderId: string;
  orderNo: string;
  status: string;
  customerName: string;
  dueDate: string;
  items: ShipmentSummaryItem[];
  orderedQuantity: number;
  packedQuantity: number;
  shippedQuantity: number;
  remainingPacked: number;
  remainingOrdered: number;
  remainingQuantity: number;
  records: ShipmentRecord[];
}

export interface ShipmentQueueItem {
  orderId: string;
  orderNo: string;
  customerName: string;
  dueDate: string;
  productCode: string;
  productName: string;
  productSpec: string;
  orderedQuantity: number;
  packedQuantity: number;
  shippedQuantity: number;
  remainingQuantity: number;
}
