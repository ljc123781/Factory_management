import type { OrderStatus, Prisma, Role } from '@prisma/client';

export const ORDER_EVENT_TYPES = {
  ORDER_CREATED: 'ORDER_CREATED',
  PURCHASE_CREATED: 'PURCHASE_CREATED',
  ARRIVAL_RECORDED: 'ARRIVAL_RECORDED',
  PRODUCTION_DISPATCHED: 'PRODUCTION_DISPATCHED',
  PRODUCTION_REPORTED: 'PRODUCTION_REPORTED',
  QC_DISPATCHED: 'QC_DISPATCHED',
  QC_RECORDED: 'QC_RECORDED',
  QC_PASSED: 'QC_PASSED',
  PACKING_DISPATCHED: 'PACKING_DISPATCHED',
  PACKING_RECORDED: 'PACKING_RECORDED',
  SHIPMENT_TRIGGERED: 'SHIPMENT_TRIGGERED',
  SHIPMENT_RECORDED: 'SHIPMENT_RECORDED',
  ORDER_COMPLETED: 'ORDER_COMPLETED',
} as const;

export type OrderEventType = (typeof ORDER_EVENT_TYPES)[keyof typeof ORDER_EVENT_TYPES];

export interface RecordOrderEventInput {
  orderId: string;
  type: OrderEventType;
  actorId?: string | null;
  actorRole?: Role | null;
  resourceType: string;
  resourceId: string;
  quantity?: number | null;
  fromStatus?: OrderStatus | null;
  toStatus?: OrderStatus | null;
  metadata?: Prisma.InputJsonValue;
}

/**
 * Writes one append-only timeline row. Must be called with the same transaction
 * client that writes the business record, so a rolled-back action leaves no
 * event and a committed action always has its event.
 */
export async function recordOrderEvent(tx: Prisma.TransactionClient, input: RecordOrderEventInput): Promise<void> {
  await tx.orderEvent.create({
    data: {
      orderId: input.orderId,
      type: input.type,
      actorId: input.actorId ?? null,
      actorRole: input.actorRole ?? null,
      resourceType: input.resourceType,
      resourceId: input.resourceId,
      quantity: input.quantity ?? null,
      fromStatus: input.fromStatus ?? null,
      toStatus: input.toStatus ?? null,
      ...(input.metadata === undefined ? {} : { metadata: input.metadata }),
    },
  });
}
