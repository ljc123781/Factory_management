export type InspectionStatus = 'PENDING' | 'RECORDED' | 'PASSED';
export type QualityDecision = 'PASS' | 'REWORK' | 'SCRAP';

export interface InspectionResult {
  inspectedQuantity: number;
  qualifiedQuantity: number;
  unqualifiedQuantity: number;
  note: string | null;
  recordedBy: { id: string; name: string };
  createdAt: string;
}

export interface Inspection {
  id: string;
  orderId: string;
  orderNo: string;
  orderStatus: string;
  customerName: string;
  dueDate: string;
  productionOrderId: string;
  status: InspectionStatus;
  decision: QualityDecision | null;
  quantity: number;
  passedQuantity: number;
  processName: string;
  product: { code: string; name: string; spec: string };
  department: { id: string; code: string; name: string };
  result: InspectionResult | null;
  createdBy: { id: string; name: string };
  decidedBy: { id: string; name: string } | null;
  decidedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export const INSPECTION_STATUS_LABELS: Record<InspectionStatus, string> = {
  PENDING: '待录入',
  RECORDED: '待决策',
  PASSED: '已放行',
};
