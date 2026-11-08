import type { OrderStatus } from '@prisma/client';

export type StageState = 'PENDING' | 'ACTIVE' | 'DONE' | 'NOT_APPLICABLE';

export interface StageTotals {
  orderedTotal: number;
  purchasedTotal: number;
  arrivedTotal: number;
  producedTotal: number;
  passedTotal: number;
  packedTotal: number;
  shippedTotal: number;
  productionComplete: boolean;
}

export interface StageEventTime {
  type: string;
  createdAt: Date;
}

export interface OrderStage {
  key: string;
  label: string;
  state: StageState;
  completedAt: string | null;
  note: string | null;
}

const STAGE_LABELS: Record<string, string> = {
  ORDER: '订单创建',
  PURCHASE: '采购下单',
  ARRIVAL: '采购到货',
  PRODUCTION: '生产完成',
  QC: '质检放行',
  PACKING: '包装完成',
  SHIPPING: '发货完成',
  COMPLETED: '订单完成',
  ELECTROPLATING: '电镀',
};

const EVENT_BY_STAGE: Record<string, string[]> = {
  ORDER: ['ORDER_CREATED'],
  PURCHASE: ['PURCHASE_CREATED'],
  ARRIVAL: ['ARRIVAL_RECORDED'],
  PRODUCTION: ['PRODUCTION_REPORTED'],
  QC: ['QC_PASSED'],
  PACKING: ['PACKING_RECORDED'],
  SHIPPING: ['SHIPMENT_RECORDED'],
  COMPLETED: ['ORDER_COMPLETED'],
};

function timeFor(stage: string, events: StageEventTime[]): string | null {
  const types = EVENT_BY_STAGE[stage] ?? [];
  const found = events.filter((event) => types.includes(event.type)).at(-1);
  return found ? found.createdAt.toISOString() : null;
}

function state(done: boolean, active: boolean): StageState {
  if (done) return 'DONE';
  if (active) return 'ACTIVE';
  return 'PENDING';
}

/**
 * Builds the nine fixed UI stages from persisted facts. Labels are presentation
 * only; keys and states are stable API values. Electroplating is always N/A in
 * the M version and never produces a fake business event.
 */
export function buildOrderStages(
  status: OrderStatus,
  totals: StageTotals,
  events: StageEventTime[],
): OrderStage[] {
  const stages: OrderStage[] = [];
  const add = (key: string, stageState: StageState, note: string | null = null) => {
    stages.push({
      key,
      label: STAGE_LABELS[key]!,
      state: stageState,
      completedAt: stageState === 'DONE' ? timeFor(key, events) : null,
      note,
    });
  };

  add('ORDER', 'DONE');
  add(
    'PURCHASE',
    state(totals.purchasedTotal > 0, status === 'PENDING_PURCHASE'),
  );
  add(
    'ARRIVAL',
    state(
      totals.purchasedTotal > 0 && totals.arrivedTotal >= totals.purchasedTotal,
      totals.purchasedTotal > 0 && totals.arrivedTotal < totals.purchasedTotal,
    ),
  );
  add(
    'PRODUCTION',
    state(totals.productionComplete, status === 'IN_PRODUCTION'),
    totals.productionComplete ? null : `${totals.producedTotal}/${totals.orderedTotal} 件已报工`,
  );
  add('QC', state(totals.passedTotal >= totals.orderedTotal, status === 'PENDING_QC'));
  add('PACKING', state(totals.packedTotal >= totals.orderedTotal, status === 'PACKING'));
  add('SHIPPING', state(totals.shippedTotal >= totals.orderedTotal, status === 'SHIPPING'));
  add('COMPLETED', state(status === 'COMPLETED', false));
  add('ELECTROPLATING', 'NOT_APPLICABLE', 'M 版本不启用电镀工序');

  return stages;
}
