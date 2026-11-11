export type OrderStatus =
  | 'PENDING_PURCHASE'
  | 'PURCHASING'
  | 'IN_PRODUCTION'
  | 'PENDING_QC'
  | 'QC_DONE'
  | 'PACKING'
  | 'SHIPPING'
  | 'COMPLETED';

export interface OrderSummary {
  id: string;
  orderNo: string;
  customerName: string;
  dueDate: string;
  status: OrderStatus;
  itemCount: number;
  totalAmountCents: number;
  createdAt: string;
}

export interface OrderItem {
  id: string;
  partId: string;
  productCode: string;
  productName: string;
  productSpec: string;
  quantity: number;
  unitPriceCents: number;
  lineAmountCents: number;
}

export interface OrderDetail {
  id: string;
  orderNo: string;
  customer: {
    id: string;
    code: string;
    name: string;
    contactName: string | null;
    phone: string | null;
  };
  dueDate: string;
  status: OrderStatus;
  remark: string | null;
  createdById: string;
  createdBy?: { id: string; name: string; email: string };
  createdAt: string;
  updatedAt: string;
  totalAmountCents: number;
  items: OrderItem[];
}

export interface OrderProfit {
  orderId: string;
  orderNo: string;
  status: OrderStatus;
  salesCents: number;
  purchaseCents: number;
  productionCents: number;
  grossProfitCents: number;
  grossMarginBasisPoints: number;
  grossMarginPercent: number;
  calculatedAt: string;
  disclaimer: string;
  basis: {
    orderItems: Array<{
      id: string;
      productCode: string;
      productName: string;
      quantity: number;
      unitPriceCents: number;
      amountCents: number;
    }>;
    purchaseItems: Array<{
      id: string;
      purchaseNo: string;
      partCode: string;
      partName: string;
      quantity: number;
      unitPriceCents: number;
      amountCents: number;
    }>;
    productionFeedbacks: Array<{
      id: string;
      productionOrderId: string;
      processName: string;
      quantity: number;
      processUnitPriceCents: number;
      amountCents: number;
    }>;
  };
}

export interface OrderAttachment {
  id: string;
  orderId: string;
  originalName: string;
  mimeType: string;
  extension: string;
  sizeBytes: number;
  createdAt: string;
  uploadedBy: { id: string; name: string; email: string } | null;
  downloadUrl: string;
}

export interface OrderListResponse {
  data: OrderSummary[];
  pagination: { page: number; pageSize: number; total: number; totalPages: number };
}
