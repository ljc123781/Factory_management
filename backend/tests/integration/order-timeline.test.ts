import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { prisma } from '../../src/common/db.js';
import { seedIdentityData } from '../../src/auth/seed.js';
import { SESSION_COOKIE_NAME, createSession } from '../../src/auth/session.js';
import { resetDatabase, startTestServer, type TestServer } from './helper.js';
import { readJson, type ApiErrorBody, type DataBody } from './http.js';
import type {
  OrderDetailDto,
  ProductionTaskDto,
  PurchaseOrderDto,
} from './contracts.js';

interface TimelineEvent {
  type: string;
  actor?: { email: string };
  resourceType?: string;
  resourceId?: string;
  createdAt?: string;
  fromStatus?: string;
  toStatus?: string;
}

interface TimelineStage {
  key: string;
  state: string;
  note?: string;
  completedAt?: string | null;
}

interface TimelineBody {
  data: {
    order: { id: string; status: string };
    events: TimelineEvent[];
    stages: TimelineStage[];
  };
}

let server: TestServer;
let adminCookie: string;
let proACookie: string;
let qcCookie: string;
let packCookie: string;
let logisticsCookie: string;
let orderId: string;
let customerId: string;
let productPartId: string;
let purchasePartId: string;
let supplierId: string;
let departmentId: string;

function api(path: string, init: RequestInit = {}, cookie = adminCookie) {
  return fetch(`${server.baseUrl}/api/v1${path}`, {
    ...init,
    headers: {
      cookie,
      ...(init.body ? { 'content-type': 'application/json' } : {}),
      ...(init.headers ?? {}),
    },
  });
}

async function loginCookie(userId: string): Promise<string> {
  return `${SESSION_COOKIE_NAME}=${(await createSession(userId)).token}`;
}

beforeAll(async () => {
  server = await startTestServer();
  await resetDatabase();
  await seedIdentityData(prisma);

  const admin = await prisma.adminUser.findUniqueOrThrow({ where: { email: 'admin@factory.local' } });
  const proA = await prisma.adminUser.findUniqueOrThrow({ where: { email: 'pro-a@factory.local' } });
  const qc = await prisma.adminUser.findUniqueOrThrow({ where: { email: 'qc@factory.local' } });
  const pack = await prisma.adminUser.findUniqueOrThrow({ where: { email: 'pack@factory.local' } });
  const logistics = await prisma.adminUser.findUniqueOrThrow({
    where: { email: 'logistics@factory.local' },
  });
  adminCookie = await loginCookie(admin.id);
  proACookie = await loginCookie(proA.id);
  qcCookie = await loginCookie(qc.id);
  packCookie = await loginCookie(pack.id);
  logisticsCookie = await loginCookie(logistics.id);

  const customer = await prisma.customer.create({
    data: { code: 'CUS-TIMELINE', name: 'Timeline Customer', contactName: 'Contact' },
  });
  const product = await prisma.part.create({
    data: { code: 'PART-TL-FG', name: 'Timeline Product', spec: 'FG' },
  });
  const raw = await prisma.part.create({
    data: { code: 'PART-TL-RM', name: 'Timeline Material', spec: 'RM', unit: 'pc' },
  });
  const supplier = await prisma.supplier.create({
    data: { code: 'SUP-TIMELINE', name: 'Timeline Supplier', contactName: 'Supplier' },
  });
  customerId = customer.id;
  productPartId = product.id;
  purchasePartId = raw.id;
  supplierId = supplier.id;
  departmentId = (await prisma.department.findUniqueOrThrow({ where: { code: 'PROD-A' } })).id;

  const orderResponse = await api('/orders', {
    method: 'POST',
    body: JSON.stringify({
      customerId,
      dueDate: '2026-12-20',
      items: [{ partId: productPartId, quantity: 100, unitPriceCents: 1250 }],
    }),
  });
  expect(orderResponse.status).toBe(201);
  const order = (await readJson<DataBody<OrderDetailDto>>(orderResponse)).data;
  orderId = order.id;
  const orderItemId = order.items[0]!.id;

  const purchaseResponse = await api(`/orders/${orderId}/purchase-orders`, {
    method: 'POST',
    body: JSON.stringify({
      supplierId,
      items: [{ orderItemId, partId: purchasePartId, quantity: 100, unitPriceCents: 252 }],
    }),
  });
  expect(purchaseResponse.status).toBe(201);
  const purchase = (await readJson<DataBody<PurchaseOrderDto>>(purchaseResponse)).data;

  const arrivalResponse = await api(
    `/purchase-items/${purchase.items[0]!.id}/arrivals`,
    {
      method: 'POST',
      headers: { 'idempotency-key': `timeline-arrival-${Date.now()}` },
      body: JSON.stringify({ quantity: 100 }),
    },
    logisticsCookie,
  );
  expect(arrivalResponse.status).toBe(201);

  const taskResponse = await api(`/orders/${orderId}/production-orders`, {
    method: 'POST',
    body: JSON.stringify({
      orderItemId,
      departmentId,
      processName: 'Turning',
      quantity: 100,
      processUnitPriceCents: 120,
      unitPriceVisible: true,
    }),
  });
  expect(taskResponse.status).toBe(201);
  const task = (await readJson<DataBody<ProductionTaskDto>>(taskResponse)).data;

  const feedbackResponse = await api(
    `/production-orders/${task.id}/feedbacks`,
    {
      method: 'POST',
      headers: { 'idempotency-key': `timeline-feedback-${Date.now()}` },
      body: JSON.stringify({ quantity: 100 }),
    },
    proACookie,
  );
  expect(feedbackResponse.status).toBe(201);

  const inspectionResponse = await api(`/orders/${orderId}/inspections`, {
    method: 'POST',
    body: JSON.stringify({ productionOrderId: task.id, quantity: 100 }),
  });
  expect(inspectionResponse.status).toBe(201);
  const inspection = (await readJson<DataBody<{ id: string }>>(inspectionResponse)).data;

  const resultResponse = await api(
    `/inspections/${inspection.id}/results`,
    {
      method: 'POST',
      body: JSON.stringify({ inspectedQuantity: 100, qualifiedQuantity: 100, unqualifiedQuantity: 0 }),
    },
    qcCookie,
  );
  expect(resultResponse.status).toBe(201);

  const passResponse = await api(`/inspections/${inspection.id}/decision`, {
    method: 'POST',
    body: JSON.stringify({ decision: 'PASS' }),
  });
  expect(passResponse.status).toBe(200);

  const dispatchPackingResponse = await api(`/orders/${orderId}/dispatch-packing`, {
    method: 'POST',
  });
  expect(dispatchPackingResponse.status).toBe(200);

  const packResponse = await api(
    `/orders/${orderId}/packing-records`,
    {
      method: 'POST',
      headers: { 'idempotency-key': `timeline-pack-${Date.now()}` },
      body: JSON.stringify({ quantity: 100 }),
    },
    packCookie,
  );
  expect(packResponse.status).toBe(201);

  const triggerResponse = await api(`/orders/${orderId}/trigger-shipment`, {
    method: 'POST',
  });
  expect(triggerResponse.status).toBe(200);

  const shipResponse = await api(
    `/orders/${orderId}/shipments`,
    {
      method: 'POST',
      headers: { 'idempotency-key': `timeline-ship-${Date.now()}` },
      body: JSON.stringify({ quantity: 100 }),
    },
    logisticsCookie,
  );
  expect(shipResponse.status).toBe(201);
});

afterAll(async () => {
  await server.close();
});

describe('order timeline and centralized guards', () => {
  it('records the full lifecycle with actor, resource and status transitions', async () => {
    const response = await api(`/orders/${orderId}/timeline`);
    expect(response.status).toBe(200);
    const body = (await readJson<TimelineBody>(response)).data;

    expect(body.order.id).toBe(orderId);
    expect(body.order.status).toBe('COMPLETED');
    expect(body.events).toHaveLength(13);
    expect(body.events.map((event) => event.type)).toEqual([
      'ORDER_CREATED',
      'PURCHASE_CREATED',
      'ARRIVAL_RECORDED',
      'PRODUCTION_DISPATCHED',
      'PRODUCTION_REPORTED',
      'QC_DISPATCHED',
      'QC_RECORDED',
      'QC_PASSED',
      'PACKING_DISPATCHED',
      'PACKING_RECORDED',
      'SHIPMENT_TRIGGERED',
      'SHIPMENT_RECORDED',
      'ORDER_COMPLETED',
    ]);

    for (const event of body.events) {
      expect(event.actor?.email).toBeTruthy();
      expect(event.resourceType).toBeTruthy();
      expect(event.resourceId).toBeTruthy();
      expect(event.createdAt).toBeTruthy();
    }
    expect(body.events[2]!.actor!.email).toBe('logistics@factory.local');
    expect(body.events[4]!.actor!.email).toBe('pro-a@factory.local');
    expect(body.events[6]!.actor!.email).toBe('qc@factory.local');
    expect(body.events[9]!.actor!.email).toBe('pack@factory.local');
    expect(body.events[12]!.fromStatus).toBe('SHIPPING');
    expect(body.events[12]!.toStatus).toBe('COMPLETED');
  });

  it('projects nine stages and marks electroplating as not applicable', async () => {
    const response = await api(`/orders/${orderId}/timeline`);
    const body = (await readJson<TimelineBody>(response)).data;
    expect(body.stages.map((stage) => stage.key)).toEqual([
      'ORDER',
      'PURCHASE',
      'ARRIVAL',
      'PRODUCTION',
      'QC',
      'PACKING',
      'SHIPPING',
      'COMPLETED',
      'ELECTROPLATING',
    ]);
    const electroplating = body.stages.find((stage) => stage.key === 'ELECTROPLATING');
    expect(electroplating!.state).toBe('NOT_APPLICABLE');
    expect(electroplating!.note).toContain('不启用电镀');
    for (const stage of body.stages.filter((item) => item.key !== 'ELECTROPLATING')) {
      expect(stage.state).toBe('DONE');
      expect(stage.completedAt).toBeTruthy();
    }
    expect(body.events.some((event) => event.type.includes('ELECTROPLATING'))).toBe(false);
  });

  it('rejects generic order status updates', async () => {
    const response = await api(`/orders/${orderId}`, {
      method: 'PATCH',
      body: JSON.stringify({ status: 'IN_PRODUCTION' }),
    });
    expect(response.status).toBe(409);
    const body = await readJson<ApiErrorBody>(response);
    expect(body.error.code).toBe('STATUS_CHANGE_NOT_ALLOWED');
    const order = await prisma.order.findUniqueOrThrow({ where: { id: orderId } });
    expect(order.status).toBe('COMPLETED');
  });

  it('uses the centralized policy for a new order', async () => {
    const response = await api('/orders', {
      method: 'POST',
      body: JSON.stringify({
        customerId,
        dueDate: '2026-12-21',
        items: [{ partId: productPartId, quantity: 10, unitPriceCents: 1250 }],
      }),
    });
    const order = (await readJson<DataBody<{ id: string }>>(response)).data;
    const summary = await api(`/orders/${order.id}/operation-summary`);
    const body = (await readJson<DataBody<{ allowedActions: string[] }>>(summary)).data;
    expect(body.allowedActions).toEqual(['CREATE_PURCHASE']);

    const timeline = await api(`/orders/${order.id}/timeline`);
    const timelineBody = (await readJson<TimelineBody>(timeline)).data;
    expect(timelineBody.stages.find((stage) => stage.key === 'ORDER')!.state).toBe('DONE');
    expect(timelineBody.stages.find((stage) => stage.key === 'PURCHASE')!.state).toBe('ACTIVE');
    expect(timelineBody.stages.find((stage) => stage.key === 'ARRIVAL')!.state).toBe('PENDING');
  });

  it('protects the timeline endpoint', async () => {
    const anonymous = await api('/orders/' + orderId + '/timeline', {}, '');
    expect(anonymous.status).toBe(401);
    const qc = await api(`/orders/${orderId}/timeline`, {}, qcCookie);
    expect(qc.status).toBe(403);
    const missing = await api('/orders/00000000-0000-4000-8000-000000000000/timeline');
    expect(missing.status).toBe(404);
  });
});
