export type ProductionStatus = 'PENDING' | 'IN_PROGRESS' | 'COMPLETED';

export interface ProductionTask {
  id: string;
  orderId: string;
  orderNo: string;
  orderStatus: string;
  orderItemId: string;
  department: { id: string; code: string; name: string };
  product: { code: string; name: string; spec: string };
  sourcePart: { id: string; code: string; name: string; spec: string } | null;
  processName: string;
  quantity: number;
  completedQuantity: number;
  remainingQuantity: number;
  status: ProductionStatus;
  unitPriceVisible: boolean;
  processUnitPriceCents?: number;
  dueDate: string;
  createdBy: { id: string; name: string };
  createdAt: string;
  updatedAt: string;
}

export interface OrderOperationSummary {
  status: string;
  allowedActions: string[];
  perItem: Array<{
    itemId: string;
    ordered: number;
    purchased: number;
    arrived: number;
    produced: number;
    passed: number;
    packed: number;
    shipped: number;
  }>;
}
