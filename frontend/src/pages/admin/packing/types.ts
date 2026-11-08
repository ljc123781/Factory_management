export interface PackingRecord {
  id: string;
  quantity: number;
  remark: string | null;
  packedAt: string;
  packedBy: { id: string; name: string };
}

export interface PackingSummaryItem {
  orderItemId: string;
  productCode: string;
  productName: string;
  productSpec: string;
  orderedQuantity: number;
  passedQuantity: number;
  packedQuantity: number;
  remainingQuantity: number;
}

export interface PackingSummary {
  orderId: string;
  orderNo: string;
  status: string;
  customerName: string;
  dueDate: string;
  items: PackingSummaryItem[];
  packedQuantity: number;
  passedQuantity: number;
  remainingQuantity: number;
  records: PackingRecord[];
}

export interface PackingQueueItem {
  orderId: string;
  orderNo: string;
  customerName: string;
  dueDate: string;
  productCode: string;
  productName: string;
  productSpec: string;
  orderedQuantity: number;
  passedQuantity: number;
  packedQuantity: number;
  remainingQuantity: number;
}
