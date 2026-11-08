import type { OrderStatus } from '@prisma/client';
import { AppError } from '../common/errors.js';

/**
 * Central order action policy. Routes compute aggregates from persisted rows,
 * then ask this module which actions are legal. The UI only displays the result;
 * every route still re-checks its own business rules before writing.
 */
export const ORDER_ACTIONS = [
  'CREATE_PURCHASE',
  'RECEIVE_PURCHASE',
  'DISPATCH_PRODUCTION',
  'DISPATCH_QC',
  'DECIDE_QC',
  'DISPATCH_PACKING',
  'TRIGGER_SHIPMENT',
] as const;

export type OrderAction = (typeof ORDER_ACTIONS)[number];

export interface OrderAggregates {
  purchasedTotal: number;
  arrivedTotal: number;
  productionComplete: boolean;
  inspectionRecorded: boolean;
  passedTotal: number;
  packedTotal: number;
}

export function deriveAllowedActions(status: OrderStatus, aggregates: OrderAggregates): OrderAction[] {
  const actions: OrderAction[] = [];

  if (status === 'PENDING_PURCHASE') {
    actions.push('CREATE_PURCHASE');
  } else if (status === 'PURCHASING') {
    if (aggregates.arrivedTotal < aggregates.purchasedTotal) {
      actions.push('RECEIVE_PURCHASE');
    } else if (aggregates.purchasedTotal > 0 && aggregates.productionComplete === false) {
      // productionComplete === false also means "not dispatched yet" in the M flow.
      actions.push('DISPATCH_PRODUCTION');
    }
  } else if (status === 'IN_PRODUCTION') {
    if (aggregates.productionComplete) {
      actions.push('DISPATCH_QC');
    }
  } else if (status === 'PENDING_QC') {
    if (aggregates.inspectionRecorded) {
      actions.push('DECIDE_QC');
    }
  } else if (status === 'QC_DONE') {
    if (aggregates.passedTotal > 0) {
      actions.push('DISPATCH_PACKING');
    }
  } else if (status === 'PACKING') {
    if (aggregates.packedTotal > 0) {
      actions.push('TRIGGER_SHIPMENT');
    }
  }

  return actions;
}

const ALLOWED_TRANSITIONS: Record<OrderStatus, OrderStatus[]> = {
  PENDING_PURCHASE: ['PURCHASING'],
  PURCHASING: ['IN_PRODUCTION'],
  IN_PRODUCTION: ['PENDING_QC'],
  PENDING_QC: ['QC_DONE'],
  QC_DONE: ['PACKING'],
  PACKING: ['SHIPPING'],
  SHIPPING: ['COMPLETED'],
  COMPLETED: [],
};

export function canTransition(from: OrderStatus, to: OrderStatus): boolean {
  return ALLOWED_TRANSITIONS[from].includes(to);
}

export function assertTransition(from: OrderStatus, to: OrderStatus): void {
  if (!canTransition(from, to)) {
    throw new AppError(
      'INVALID_STATUS_TRANSITION',
      409,
      `订单状态不能从 ${from} 直接变为 ${to}；请通过对应业务动作推进`,
      { from, to },
    );
  }
}
