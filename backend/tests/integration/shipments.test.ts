import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { prisma } from '../../src/common/db.js';
import { seedIdentityData } from '../../src/auth/seed.js';
import { SESSION_COOKIE_NAME, createSession } from '../../src/auth/session.js';
import { resetDatabase, startTestServer, type TestServer } from './helper.js';
import { readJson, type ApiErrorBody, type DataBody } from './http.js';
import type {
  InspectionDto,
  OrderDto,
  OrderStatusDto,
  ProductionTaskDto,
  PurchaseOrderDto,
  ShipmentDto,
  ShipmentSummaryDto,
} from './contracts.js';

interface ShipmentLimitErrorBody {
  error: {
    code: string;
    message: string;
    details: {
      remainingPacked: number;
      remainingOrdered: number;
      availableQuantity: number;
    };
  };
}

let server: TestServer;
let adminCookie: string;
let proACookie: string;
let qcCookie: string;
let packCookie: string;
let logisticsCookie: string;
let customerId: string;
let productPartId: string;
let purchasePartId: string;
let supplierId: string;
let prodADepartmentId: string;

let fixtureSequence = 0;

beforeAll(async () => {
  server = await startTestServer();
});

afterAll(async () => {
  await server.close();
});

beforeEach(async () => {
  fixtureSequence = 0;
  await resetDatabase();
  await seedIdentityData(prisma);

  const admin = await prisma.adminUser.findUniqueOrThrow({ where: { email: 'admin@factory.local' } });
  const proA = await prisma.adminUser.findUniqueOrThrow({ where: { email: 'pro-a@factory.local' } });
  const qc = await prisma.adminUser.findUniqueOrThrow({ where: { email: 'qc@factory.local' } });
  const pack = await prisma.adminUser.findUniqueOrThrow({ where: { email: 'pack@factory.local' } });
  const logistics = await prisma.adminUser.findUniqueOrThrow({
    where: { email: 'logistics@factory.local' },
  });
  adminCookie = `${SESSION_COOKIE_NAME}=${(await createSession(admin.id)).token}`;
  proACookie = `${SESSION_COOKIE_NAME}=${(await createSession(proA.id)).token}`;
  qcCookie = `${SESSION_COOKIE_NAME}=${(await createSession(qc.id)).token}`;
  packCookie = `${SESSION_COOKIE_NAME}=${(await createSession(pack.id)).token}`;
  logisticsCookie = `${SESSION_COOKIE_NAME}=${(await createSession(logistics.id)).token}`;

  const customer = await prisma.customer.create({
    data: { code: 'CUS-SHIP', name: '发货验收客户', contactName: '发货联系人', phone: '13800000011' },
  });
  const productPart = await prisma.part.create({
    data: { code: 'PART-SHIP-FG', name: '发货成品', spec: '成品规格' },
  });
  const purchasePart = await prisma.part.create({
    data: { code: 'PART-SHIP-RM', name: '发货原料', spec: '原料规格', unit: '件' },
  });
  const supplier = await prisma.supplier.create({
    data: { code: 'SUP-SHIP', name: '发货供应商', contactName: '供应商联系人', phone: '13900000011' },
  });
  customerId = customer.id;
  productPartId = productPart.id;
  purchasePartId = purchasePart.id;
  supplierId = supplier.id;
  prodADepartmentId = (await prisma.department.findUniqueOrThrow({ where: { code: 'PROD-A' } })).id;
});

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

async function createOrder(quantity = 100) {
  fixtureSequence += 1;
  const response = await api('/orders', {
    method: 'POST',
    body: JSON.stringify({
      customerId,
      dueDate: '2026-12-01',
      items: [{ partId: productPartId, quantity, unitPriceCents: 1250 }],
    }),
  });
  expect(response.status).toBe(201);
  return (await readJson<DataBody<OrderDto>>(response)).data;
}

async function createReadyOrder(quantity = 100) {
  const order = await createOrder(quantity);
  const purchaseResponse = await api(`/orders/${order.id}/purchase-orders`, {
    method: 'POST',
    body: JSON.stringify({
      supplierId,
      items: [
        { orderItemId: order.items[0]!.id, partId: purchasePartId, quantity, unitPriceCents: 252 },
      ],
    }),
  });
  expect(purchaseResponse.status).toBe(201);
  const purchase = (await readJson<DataBody<PurchaseOrderDto>>(purchaseResponse)).data;
  const arrivalResponse = await api(
    `/purchase-items/${purchase.items[0]!.id}/arrivals`,
    {
      method: 'POST',
      headers: { 'idempotency-key': `ship-ready-${Date.now()}-${fixtureSequence}` },
      body: JSON.stringify({ quantity }),
    },
    logisticsCookie,
  );
  expect(arrivalResponse.status).toBe(201);
  return { order, orderItemId: order.items[0]!.id };
}

async function completedProduction(quantity = 100) {
  const { order, orderItemId } = await createReadyOrder(quantity);
  const taskResponse = await api(`/orders/${order.id}/production-orders`, {
    method: 'POST',
    body: JSON.stringify({
      orderItemId,
      departmentId: prodADepartmentId,
      processName: '发货前工序',
      quantity,
      processUnitPriceCents: 120,
      unitPriceVisible: true,
    }),
  });
  expect(taskResponse.status).toBe(201);
  const task = (await readJson<DataBody<ProductionTaskDto>>(taskResponse)).data;
  const feedback = await api(
    `/production-orders/${task.id}/feedbacks`,
    {
      method: 'POST',
      headers: { 'idempotency-key': `ship-feedback-${Date.now()}-${fixtureSequence}` },
      body: JSON.stringify({ quantity }),
    },
    proACookie,
  );
  expect(feedback.status).toBe(201);
  const inspectionResponse = await api(`/orders/${order.id}/inspections`, {
    method: 'POST',
    body: JSON.stringify({ productionOrderId: task.id, quantity }),
  });
  expect(inspectionResponse.status).toBe(201);
  const inspection = (await readJson<DataBody<InspectionDto>>(inspectionResponse)).data;
  const recorded = await api(
    `/inspections/${inspection.id}/results`,
    {
      method: 'POST',
      body: JSON.stringify({
        inspectedQuantity: quantity,
        qualifiedQuantity: quantity,
        unqualifiedQuantity: 0,
      }),
    },
    qcCookie,
  );
  expect(recorded.status).toBe(201);
  return { order, task, inspection };
}

async function passedInspection(quantity = 100) {
  const fixture = await completedProduction(quantity);
  const decision = await api(`/inspections/${fixture.inspection.id}/decision`, {
    method: 'POST',
    body: JSON.stringify({ decision: 'PASS' }),
  });
  expect(decision.status).toBe(200);
  return fixture;
}

async function dispatchPacking(orderId: string, cookie = adminCookie) {
  return api(`/orders/${orderId}/dispatch-packing`, { method: 'POST' }, cookie);
}

async function pack(
  orderId: string,
  quantity: number,
  key = `ship-pack-${Date.now()}-${Math.random()}`,
) {
  return api(
    `/orders/${orderId}/packing-records`,
    {
      method: 'POST',
      headers: { 'idempotency-key': key },
      body: JSON.stringify({ quantity }),
    },
    packCookie,
  );
}

async function completedPacking(quantity = 100) {
  const fixture = await passedInspection(quantity);
  const dispatched = await dispatchPacking(fixture.order.id);
  expect(dispatched.status).toBe(200);
  const packed = await pack(fixture.order.id, quantity);
  expect(packed.status).toBe(201);
  return fixture;
}

async function trigger(orderId: string, cookie = adminCookie) {
  return api(`/orders/${orderId}/trigger-shipment`, { method: 'POST' }, cookie);
}

async function ship(
  orderId: string,
  quantity: number,
  key = `ship-${Date.now()}-${Math.random()}`,
  cookie = logisticsCookie,
) {
  return api(
    `/orders/${orderId}/shipments`,
    {
      method: 'POST',
      headers: { 'idempotency-key': key },
      body: JSON.stringify({ quantity }),
    },
    cookie,
  );
}

describe('shipping', () => {
  it('requires authentication and the right roles', async () => {
    const { order } = await completedPacking();

    const anonymous = await trigger(order.id, '');
    expect(anonymous.status).toBe(401);

    const qcTrigger = await trigger(order.id, qcCookie);
    expect(qcTrigger.status).toBe(403);

    expect((await trigger(order.id)).status).toBe(200);

    const adminShip = await ship(order.id, 1, 'admin-ship', adminCookie);
    expect(adminShip.status).toBe(403);

    const qcQueue = await api('/tablet/logistics/queue', {}, qcCookie);
    expect(qcQueue.status).toBe(403);

    const adminQueue = await api('/tablet/logistics/queue');
    expect(adminQueue.status).toBe(403);

    const anonymousShip = await ship(order.id, 1, 'anon-ship', '');
    expect(anonymousShip.status).toBe(401);
  });

  it('triggers shipment only from PACKING and does not trigger twice', async () => {
    const { order } = await passedInspection();

    const early = await trigger(order.id);
    expect(early.status).toBe(409);
    expect((await readJson<ApiErrorBody>(early)).error.code).toBe('ORDER_NOT_SHIPPABLE');

    const dispatched = await dispatchPacking(order.id);
    expect(dispatched.status).toBe(200);
    expect((await pack(order.id, 100)).status).toBe(201);

    const triggered = await trigger(order.id);
    expect(triggered.status).toBe(200);
    expect((await readJson<DataBody<OrderStatusDto>>(triggered)).data.status).toBe('SHIPPING');

    const again = await trigger(order.id);
    expect(again.status).toBe(409);
    expect((await readJson<ApiErrorBody>(again)).error.code).toBe('SHIPMENT_ALREADY_TRIGGERED');

    expect(
      await prisma.auditLog.count({ where: { action: 'shipment.trigger', resourceId: order.id } }),
    ).toBe(1);
  });

  it('rejects shipping before the administrator triggers shipment', async () => {
    const { order } = await completedPacking();

    const early = await ship(order.id, 10);
    expect(early.status).toBe(409);
    expect((await readJson<ApiErrorBody>(early)).error.code).toBe('SHIPMENT_NOT_TRIGGERED');
  });

  it('ships the full packed quantity once and completes the order', async () => {
    const { order } = await completedPacking();
    expect((await trigger(order.id)).status).toBe(200);

    const response = await ship(order.id, 100, 'ship-full');
    expect(response.status).toBe(201);
    const body = (await readJson<DataBody<ShipmentDto>>(response)).data;
    expect(body.shippedQuantity).toBe(100);
    expect(body.orderStatus).toBe('COMPLETED');

    const persisted = await prisma.order.findUniqueOrThrow({ where: { id: order.id } });
    expect(persisted.status).toBe('COMPLETED');

    const queue = await api('/tablet/logistics/queue', {}, logisticsCookie);
    expect((await readJson<DataBody<ShipmentDto[]>>(queue)).data).toHaveLength(0);

    expect(
      await prisma.auditLog.count({ where: { action: 'shipment.create' } }),
    ).toBe(1);
    expect(
      await prisma.auditLog.count({ where: { action: 'order.complete', resourceId: order.id } }),
    ).toBe(1);
  });

  it('caps each shipment by both packed and ordered remainders', async () => {
    const { order } = await completedPacking();
    expect((await trigger(order.id)).status).toBe(200);

    const over = await ship(order.id, 101, 'ship-over');
    expect(over.status).toBe(409);
    const overBody = (await readJson<ShipmentLimitErrorBody>(over)).error;
    expect(overBody.code).toBe('SHIPMENT_EXCEEDS_REMAINING');
    expect(overBody.details.remainingPacked).toBe(100);
    expect(overBody.details.remainingOrdered).toBe(100);
    expect(overBody.details.availableQuantity).toBe(100);

    expect((await ship(order.id, 60, 'ship-60')).status).toBe(201);

    const overSecond = await ship(order.id, 41, 'ship-41');
    expect(overSecond.status).toBe(409);
    expect((await readJson<ShipmentLimitErrorBody>(overSecond)).error.details.availableQuantity).toBe(40);

    const second = await ship(order.id, 40, 'ship-40');
    expect(second.status).toBe(201);
    expect((await readJson<DataBody<ShipmentDto>>(second)).data.orderStatus).toBe('COMPLETED');
  });

  it('replays the same key without adding quantity and rejects new keys after completion', async () => {
    const { order } = await completedPacking();
    expect((await trigger(order.id)).status).toBe(200);

    const first = await ship(order.id, 100, 'ship-replay');
    expect(first.status).toBe(201);
    const firstBody = (await readJson<DataBody<ShipmentDto>>(first)).data;

    const replay = await ship(order.id, 100, 'ship-replay');
    expect(replay.status).toBe(201);
    expect(replay.headers.get('idempotency-replayed')).toBe('true');
    const replayBody = (await readJson<DataBody<ShipmentDto>>(replay)).data;
    expect(replayBody.id).toBe(firstBody.id);
    expect(replayBody.shippedQuantity).toBe(100);

    expect(await prisma.shipment.count({ where: { orderId: order.id } })).toBe(1);

    const afterComplete = await ship(order.id, 1, 'ship-after-complete');
    expect(afterComplete.status).toBe(409);
    expect((await readJson<ApiErrorBody>(afterComplete)).error.code).toBe('ORDER_ALREADY_COMPLETED');
  });

  it('allows only one of two concurrent different-key shipments to pass the gate', async () => {
    const { order } = await completedPacking();
    expect((await trigger(order.id)).status).toBe(200);

    const [a, b] = await Promise.all([
      ship(order.id, 60, 'ship-concurrent-a'),
      ship(order.id, 60, 'ship-concurrent-b'),
    ]);
    const statuses = [a.status, b.status].sort();
    expect(statuses).toEqual([201, 409]);
    expect(await prisma.shipment.count({ where: { orderId: order.id } })).toBe(1);

    const remaining = await api(`/orders/${order.id}/shipment-summary`, {}, logisticsCookie);
    const summary = (await readJson<DataBody<ShipmentSummaryDto>>(remaining)).data;
    expect(summary.shippedQuantity).toBe(60);
    expect(summary.remainingQuantity).toBe(40);
  });

  it('validates quantities, keys and permissions on summaries', async () => {
    const { order } = await completedPacking();
    expect((await trigger(order.id)).status).toBe(200);

    const missingKey = await api(
      `/orders/${order.id}/shipments`,
      { method: 'POST', body: JSON.stringify({ quantity: 1 }) },
      logisticsCookie,
    );
    expect(missingKey.status).toBe(400);
    expect((await readJson<ApiErrorBody>(missingKey)).error.code).toBe('IDEMPOTENCY_KEY_REQUIRED');

    for (const quantity of [0, -1, 1.5, '10']) {
      const response = await ship(order.id, quantity as number, `ship-invalid-${String(quantity)}`);
      expect(response.status).toBe(400);
    }

    const unknown = await api('/orders/00000000-0000-4000-8000-000000000000/shipment-summary');
    expect(unknown.status).toBe(404);

    const qcSummary = await api(`/orders/${order.id}/shipment-summary`, {}, qcCookie);
    expect(qcSummary.status).toBe(403);

    const adminSummary = await api(`/orders/${order.id}/shipment-summary`);
    expect(adminSummary.status).toBe(200);
    const logisticsSummary = await api(
      `/orders/${order.id}/shipment-summary`,
      {},
      logisticsCookie,
    );
    expect(logisticsSummary.status).toBe(200);
  });

  it('rejects a zero quantity at the database layer', async () => {
    const { order } = await completedPacking(100);
    const logistics = await prisma.adminUser.findUniqueOrThrow({
      where: { email: 'logistics@factory.local' },
    });

    await expect(
      prisma.shipment.create({
        data: {
          orderId: order.id,
          orderItemId: order.items[0]!.id,
          quantity: 0,
          shippedById: logistics.id,
        },
      }),
    ).rejects.toThrow();
  });
});
