import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { prisma } from '../../src/common/db.js';
import { seedIdentityData } from '../../src/auth/seed.js';
import { SESSION_COOKIE_NAME, createSession } from '../../src/auth/session.js';
import { resetDatabase, startTestServer, type TestServer } from './helper.js';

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
let packUserId: string;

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
  packUserId = pack.id;

  const customer = await prisma.customer.create({
    data: { code: 'CUS-PACK', name: '包装验收客户', contactName: '包装联系人', phone: '13800000010' },
  });
  const productPart = await prisma.part.create({
    data: { code: 'PART-PACK-FG', name: '包装成品', spec: '成品规格' },
  });
  const purchasePart = await prisma.part.create({
    data: { code: 'PART-PACK-RM', name: '包装原料', spec: '原料规格', unit: '件' },
  });
  const supplier = await prisma.supplier.create({
    data: { code: 'SUP-PACK', name: '包装供应商', contactName: '供应商联系人', phone: '13900000010' },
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
  return (await response.json() as any).data;
}

async function createReadyOrder(quantity = 100) {
  const order = await createOrder(quantity);
  const purchaseResponse = await api(`/orders/${order.id}/purchase-orders`, {
    method: 'POST',
    body: JSON.stringify({
      supplierId,
      items: [
        { orderItemId: order.items[0].id, partId: purchasePartId, quantity, unitPriceCents: 252 },
      ],
    }),
  });
  expect(purchaseResponse.status).toBe(201);
  const purchase = (await purchaseResponse.json() as any).data;
  const arrivalResponse = await api(
    `/purchase-items/${purchase.items[0].id}/arrivals`,
    {
      method: 'POST',
      headers: { 'idempotency-key': `pack-ready-${Date.now()}-${fixtureSequence}` },
      body: JSON.stringify({ quantity }),
    },
    logisticsCookie,
  );
  expect(arrivalResponse.status).toBe(201);
  return { order, orderItemId: order.items[0].id as string };
}

async function completedProduction() {
  const { order, orderItemId } = await createReadyOrder();
  const taskResponse = await api(`/orders/${order.id}/production-orders`, {
    method: 'POST',
    body: JSON.stringify({
      orderItemId,
      departmentId: prodADepartmentId,
      processName: '包装前工序',
      quantity: 100,
      processUnitPriceCents: 120,
      unitPriceVisible: true,
    }),
  });
  expect(taskResponse.status).toBe(201);
  const task = (await taskResponse.json() as any).data;
  const feedback = await api(
    `/production-orders/${task.id}/feedbacks`,
    {
      method: 'POST',
      headers: { 'idempotency-key': `pack-feedback-${Date.now()}-${fixtureSequence}` },
      body: JSON.stringify({ quantity: 100 }),
    },
    proACookie,
  );
  expect(feedback.status).toBe(201);
  const inspectionResponse = await api(`/orders/${order.id}/inspections`, {
    method: 'POST',
    body: JSON.stringify({ productionOrderId: task.id, quantity: 100 }),
  });
  expect(inspectionResponse.status).toBe(201);
  const inspection = (await inspectionResponse.json() as any).data;
  const recorded = await api(
    `/inspections/${inspection.id}/results`,
    {
      method: 'POST',
      body: JSON.stringify({ inspectedQuantity: 100, qualifiedQuantity: 100, unqualifiedQuantity: 0 }),
    },
    qcCookie,
  );
  expect(recorded.status).toBe(201);
  return { order, task, inspection };
}

async function passedInspection() {
  const fixture = await completedProduction();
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

async function pack(orderId: string, quantity: number, key = `pack-${Date.now()}-${Math.random()}`) {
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

describe('packing', () => {
  it('requires authentication and the packaging role', async () => {
    const { order } = await passedInspection();

    const anonymous = await api(`/orders/${order.id}/dispatch-packing`, { method: 'POST' }, '');
    expect(anonymous.status).toBe(401);

    const packDispatch = await dispatchPacking(order.id, packCookie);
    expect(packDispatch.status).toBe(403);

    const qcQueue = await api('/tablet/packing/queue', {}, qcCookie);
    expect(qcQueue.status).toBe(403);

    const anonymousPack = await api(
      `/orders/${order.id}/packing-records`,
      {
        method: 'POST',
        headers: { 'idempotency-key': 'anon-pack' },
        body: JSON.stringify({ quantity: 1 }),
      },
      '',
    );
    expect(anonymousPack.status).toBe(401);

    const adminQueue = await api('/tablet/packing/queue');
    expect(adminQueue.status).toBe(403);
  });

  it('dispatches only after a passed inspection and then locks the order into PACKING', async () => {
    const { order, inspection } = await completedProduction();

    const early = await dispatchPacking(order.id);
    expect(early.status).toBe(409);
    expect((await early.json() as any).error.code).toBe('ORDER_NOT_PACKABLE');

    const decision = await api(`/inspections/${inspection.id}/decision`, {
      method: 'POST',
      body: JSON.stringify({ decision: 'PASS' }),
    });
    expect(decision.status).toBe(200);

    const dispatched = await dispatchPacking(order.id);
    expect(dispatched.status).toBe(200);
    const body = (await dispatched.json() as any).data;
    expect(body.status).toBe('PACKING');

    const again = await dispatchPacking(order.id);
    expect(again.status).toBe(409);
    expect((await again.json() as any).error.code).toBe('PACKING_ALREADY_DISPATCHED');

    const audits = await prisma.auditLog.count({
      where: { action: 'packing.dispatch', resourceId: order.id },
    });
    expect(audits).toBe(1);
  });

  it('rejects packing before dispatch', async () => {
    const { order } = await passedInspection();
    const response = await pack(order.id, 10);
    expect(response.status).toBe(409);
    expect((await response.json() as any).error.code).toBe('PACKING_NOT_DISPATCHED');
  });

  it('packs the full released quantity, is idempotent and removes the order from the queue', async () => {
    const { order } = await passedInspection();
    expect((await dispatchPacking(order.id)).status).toBe(200);

    const key = `pack-full-${Date.now()}`;
    const first = await pack(order.id, 100, key);
    expect(first.status).toBe(201);
    expect(first.headers.get('idempotency-replayed')).toBe('false');
    const firstBody = (await first.json() as any).data;
    expect(firstBody.packedQuantity).toBe(100);
    expect(firstBody.remainingQuantity).toBe(0);

    const replay = await pack(order.id, 100, key);
    expect(replay.status).toBe(201);
    expect(replay.headers.get('idempotency-replayed')).toBe('true');
    const replayBody = (await replay.json() as any).data;
    expect(replayBody.id).toBe(firstBody.id);
    expect(
      await prisma.packingRecord.count({ where: { orderId: order.id } }),
    ).toBe(1);

    const summary = await api(`/orders/${order.id}/packing-summary`, {}, packCookie);
    expect(summary.status).toBe(200);
    const data = (await summary.json() as any).data;
    expect(data.passedQuantity).toBe(100);
    expect(data.packedQuantity).toBe(100);
    expect(data.remainingQuantity).toBe(0);

    const queue = await api('/tablet/packing/queue', {}, packCookie);
    expect(queue.status).toBe(200);
    expect((await queue.json() as any).data).toEqual([]);

    const audits = await prisma.auditLog.count({ where: { action: 'packing.create' } });
    expect(audits).toBe(1);
  });

  it('rejects over-packing with a 409 and keeps the cumulative quantity unchanged', async () => {
    const { order } = await passedInspection();
    await dispatchPacking(order.id);

    const over = await pack(order.id, 101);
    expect(over.status).toBe(409);
    const error = (await over.json() as any).error;
    expect(error.code).toBe('PACKING_EXCEEDS_PASSED');
    expect(error.details.passedQuantity).toBe(100);
    expect(error.details.packedQuantity).toBe(0);
    expect(error.details.remainingQuantity).toBe(100);
    expect(error.details.requested).toBe(101);

    expect((await pack(order.id, 100)).status).toBe(201);
    const extra = await pack(order.id, 1);
    expect(extra.status).toBe(409);
    expect(
      await prisma.packingRecord.aggregate({ where: { orderId: order.id }, _sum: { quantity: true } }),
    ).toMatchObject({ _sum: { quantity: 100 } });
  });

  it('supports partial packing and the same cumulative gate', async () => {
    const { order } = await passedInspection();
    await dispatchPacking(order.id);

    expect((await pack(order.id, 60)).status).toBe(201);
    expect((await pack(order.id, 40)).status).toBe(201);
    const extra = await pack(order.id, 1);
    expect(extra.status).toBe(409);
    expect((await extra.json() as any).error.details.remainingQuantity).toBe(0);
  });

  it('does not let an unpassed inspection increase another order’s packable quantity', async () => {
    const first = await passedInspection();
    await dispatchPacking(first.order.id);
    expect((await pack(first.order.id, 100)).status).toBe(201);

    const second = await completedProduction();
    const secondDispatch = await dispatchPacking(second.order.id);
    expect(secondDispatch.status).toBe(409);
    expect((await secondDispatch.json() as any).error.code).toBe('ORDER_NOT_PACKABLE');

    const secondSummary = await api(`/orders/${second.order.id}/packing-summary`, {}, packCookie);
    expect((await secondSummary.json() as any).data.passedQuantity).toBe(0);

    const firstSummary = await api(`/orders/${first.order.id}/packing-summary`, {}, packCookie);
    expect((await firstSummary.json() as any).data.packedQuantity).toBe(100);
  });

  it('validates ids, quantities and permissions on the summary', async () => {
    const { order } = await passedInspection();
    await dispatchPacking(order.id);

    const zero = await pack(order.id, 0);
    expect(zero.status).toBe(400);
    const negative = await pack(order.id, -1);
    expect(negative.status).toBe(400);
    const fraction = await pack(order.id, 1.5);
    expect(fraction.status).toBe(400);

    const missing = await api('/orders/00000000-0000-4000-8000-000000000000/packing-summary');
    expect(missing.status).toBe(404);

    const qcSummary = await api(`/orders/${order.id}/packing-summary`, {}, qcCookie);
    expect(qcSummary.status).toBe(403);
    const adminSummary = await api(`/orders/${order.id}/packing-summary`);
    expect(adminSummary.status).toBe(200);
  });

  it('enforces the positive quantity CHECK in the database', async () => {
    const { order } = await passedInspection();
    await expect(
      prisma.packingRecord.create({
        data: {
          orderId: order.id,
          orderItemId: order.items[0].id,
          quantity: 0,
          packedById: packUserId,
        },
      }),
    ).rejects.toBeTruthy();
  });
});
