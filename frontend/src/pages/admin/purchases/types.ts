import type { OrderStatus } from '../orders/types';

export type PurchaseStatus = 'ORDERED' | 'PARTIALLY_ARRIVED' | 'ARRIVED';

export const PURCHASE_STATUS_LABELS: Record<PurchaseStatus, string> = {
  ORDERED: '已下单',
  PARTIALLY_ARRIVED: '部分到货',
  ARRIVED: '已到货',
};

export interface PurchaseItem {
  id: string;
  orderItemId: string;
  partId: string;
  partCode: string;
  partName: string;
  partSpec: string;
  partUnit: string | null;
  quantity: number;
  unitPriceCents: number;
  lineAmountCents: number;
}

export interface PurchaseOrder {
  id: string;
  purchaseNo: string;
  orderId: string;
  order: { id: string; orderNo: string; status: OrderStatus };
  supplier: {
    id: string;
    code: string;
    name: string;
    contactName: string | null;
    phone: string | null;
  };
  status: PurchaseStatus;
  remark: string | null;
  createdBy: { id: string; name: string; email: string };
  totalAmountCents: number;
  createdAt: string;
  updatedAt: string;
  items: PurchaseItem[];
}
