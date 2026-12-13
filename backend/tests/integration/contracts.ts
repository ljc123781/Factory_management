/**
 * Response DTOs used by integration tests.
 *
 * These intentionally describe the JSON API (dates are strings, money is
 * integer cents), not the Prisma row shape.
 */

export interface OrderCustomerDto {
  id: string;
  code: string;
  name: string;
  contactName?: string | null;
  phone?: string | null;
}

export interface OrderItemDto {
  id: string;
  partId: string;
  productCode: string;
  productName: string;
  productSpec: string;
  quantity: number;
  unitPriceCents: number;
  lineAmountCents: number;
}

export interface OrderDto {
  id: string;
  orderNo: string;
  status: string;
  totalAmountCents: number;
  dueDate: string;
  createdAt: string;
  customer: OrderCustomerDto;
  items: OrderItemDto[];
}

export interface OrderDetailDto extends OrderDto {
  createdBy: { id: string; name: string; email: string };
}

export interface OrderListBody {
  data: OrderDto[];
  pagination: {
    page: number;
    pageSize: number;
    total: number;
    totalPages: number;
  };
}

export interface OperationSummaryDto {
  orderId: string;
  status: string;
  allowedActions: string[];
  perItem: Array<{
    itemId: string;
    ordered: number;
    purchased: number;
    arrived: number;
    shipped: number;
    packed?: number;
    passed?: number;
  }>;
}

export interface PurchaseItemDto {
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
  arrivedQuantity?: number;
  remainingQuantity?: number;
}

export interface PurchaseOrderDto {
  id: string;
  purchaseNo: string;
  status: string;
  totalAmountCents: number;
  order: { id: string; orderNo: string };
  supplier: {
    id: string;
    code: string;
    name: string;
    contactName?: string | null;
    phone?: string | null;
  };
  items: PurchaseItemDto[];
}

export interface ArrivalDto {
  id: string;
  purchaseItemId: string;
  purchaseOrderId: string;
  purchaseNo: string;
  orderId: string;
  orderNo: string;
  quantity: number;
  purchaseQuantity: number;
  cumulativeArrived: number;
  remainingQuantity: number;
  purchaseStatus: string;
  arrivedAt: string;
}

export interface ArrivalHistoryDto {
  purchaseItemId: string;
  purchaseQuantity: number;
  arrivedQuantity: number;
  remainingQuantity: number;
  arrivals: Array<{ id: string; quantity: number; arrivedAt: string }>;
}

export interface PendingArrivalDto {
  purchaseItemId: string;
  purchaseNo: string;
  purchaseQuantity: number;
  arrivedQuantity: number;
  remainingQuantity: number;
}

export interface ProductionTaskDto {
  id: string;
  orderId: string;
  orderNo: string;
  orderItemId: string;
  department: { id: string; code: string; name?: string };
  product: { code: string; name: string; spec: string };
  sourcePart: { code: string; name: string; spec: string };
  processName: string;
  quantity: number;
  completedQuantity: number;
  remainingQuantity: number;
  status: string;
  unitPriceVisible: boolean;
  processUnitPriceCents?: number;
  createdBy?: { id: string; name: string; email: string };
}

export interface ProductionFeedbackDto {
  id: string;
  completedQuantity: number;
  remainingQuantity: number;
  status: string;
}

export interface MasterDataDto {
  id: string;
  code: string;
  name: string;
  active: boolean;
  deletedAt?: string | null;
}

export interface CustomerDto extends MasterDataDto {
  contactName?: string | null;
  phone?: string | null;
}

export interface SupplierDto extends MasterDataDto {
  contactName?: string | null;
  phone?: string | null;
}

export interface PartDto extends MasterDataDto {
  spec: string;
  unit?: string | null;
}

export interface DepartmentDto extends MasterDataDto {
  category: string;
}

export interface EmployeeDto {
  id: string;
  employeeNo: string;
  name: string;
  departmentId: string;
  active: boolean;
  deletedAt?: string | null;
  department: { id: string; code: string; name: string; category: string };
}

export interface MasterDataListBody<T> {
  data: T[];
  pagination: {
    page: number;
    pageSize: number;
    total: number;
    totalPages: number;
  };
}

export interface ArrivalByKeyDto {
  key: string;
  status: string;
  responseStatus: number;
  resourceId: string;
  arrival: { id: string; quantity: number };
}

export interface InspectionResultDto {
  id: string;
  inspectedQuantity: number;
  qualifiedQuantity: number;
  unqualifiedQuantity: number;
  note?: string | null;
}

export interface InspectionDto {
  id: string;
  orderId: string;
  orderNo?: string;
  productionOrderId: string;
  status: string;
  quantity: number;
  passedQuantity: number;
  decision: string | null;
  result?: InspectionResultDto | null;
}

export interface ExceptionTaskDto {
  id: string;
  productName: string;
  processName: string;
  departmentName: string;
}

export interface ExceptionReporterDto {
  id: string;
  name: string;
  email: string;
  role: string;
  departmentName?: string | null;
}

export interface ExceptionReportDto {
  id: string;
  orderId: string;
  orderNo: string;
  productionOrderId: string | null;
  description: string;
  productionTask: ExceptionTaskDto | null;
  reporter: ExceptionReporterDto;
  createdAt: string;
}

export interface ExceptionOptionDto {
  id: string;
  orderNo?: string;
  productionTask: ExceptionTaskDto | null;
}

export interface OrderStatusDto {
  id: string;
  status: string;
}

export interface ShipmentDto {
  id: string;
  shippedQuantity: number;
  orderStatus: string;
}

export interface ShipmentSummaryDto {
  shippedQuantity: number;
  remainingQuantity: number;
}

export interface PackingRecordDto {
  id: string;
  packedQuantity: number;
  remainingQuantity: number;
}

export interface PackingSummaryDto {
  passedQuantity: number;
  packedQuantity: number;
  remainingQuantity: number;
}
