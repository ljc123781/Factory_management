import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { prisma } from '../../src/common/db.js';
import { seedIdentityData } from '../../src/auth/seed.js';
import { SESSION_COOKIE_NAME, createSession } from '../../src/auth/session.js';
import { resetDatabase, startTestServer, type TestServer } from './helper.js';
import { readJson, type ApiErrorBody, type DataBody } from './http.js';
import type {
  OperationSummaryDto,
  OrderDto,
  ProductionFeedbackDto,
  ProductionTaskDto,
  PurchaseOrderDto,
} from './contracts.js';

let server: TestServer;
let adminCookie: string;
let proACookie: string;
let proBCookie: string;
let qcCookie: string;
let logisticsCookie: string;
let customerId: string;
let productPartId: string;
let purchasePartId: string;
let supplierId: string;
let prodADepartmentId: string;
let prodBDepartmentId: string;
let logDepartmentId: string;
let proAUserId: string;
let proBUserId: string;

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
  const proB = await prisma.adminUser.findUniqueOrThrow({ where: { email: 'pro-b@factory.local' } });
  const qc = await prisma.adminUser.findUniqueOrThrow({ where: { email: 'qc@factory.local' } });
  const logistics = await prisma.adminUser.findUniqueOrThrow({
    where: { email: 'logistics@factory.local' },
  });
  proAUserId = proA.id;
  proBUserId = proB.id;
  adminCookie = `${SESSION_COOKIE_NAME}=${(await createSession(admin.id)).token}`;
  proACookie = `${SESSION_COOKIE_NAME}=${(await createSession(proA.id)).token}`;
  proBCookie = `${SESSION_COOKIE_NAME}=${(await createSession(proB.id)).token}`;
  qcCookie = `${SESSION_COOKIE_NAME}=${(await createSession(qc.id)).token}`;
  logisticsCookie = `${SESSION_COOKIE_NAME}=${(await createSession(logistics.id)).token}`;

  const customer = await prisma.customer.create({
    data: { code: 'CUS-PROD', name: '生产客户', contactName: '王经理', phone: '13800000005' },
  });
  const productPart = await prisma.part.create({
    data: { code: 'PART-PROD-FG', name: '生产成品', spec: '成品规格' },
  });
  const purchasePart = await prisma.part.create({
    data: { code: 'PART-PROD-RM', name: '生产原料', spec: '原料规格', unit: '件' },
  });
  const supplier = await prisma.supplier.create({
    data: { code: 'SUP-PROD', name: '生产供应商', contactName: '赵经理', phone: '13900000002' },
  });
  customerId = customer.id;
  productPartId = productPart.id;
  purchasePartId = purchasePart.id;
  supplierId = supplier.id;

  prodADepartmentId = (await prisma.department.findUniqueOrThrow({ where: { code: 'PROD-A' } })).id;
  prodBDepartmentId = (await prisma.department.findUniqueOrThrow({ where: { code: 'PROD-B' } })).id;
  logDepartmentId = (await prisma.department.findUniqueOrThrow({ where: { code: 'LOG' } })).id;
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
  fixtureSequence += 1;
  const order = await createOrder(quantity);
  const purchaseResponse = await api(`/orders/${order.id}/purchase-orders`, {
    method: 'POST',
    body: JSON.stringify({
      supplierId,
      items: [
        {
          orderItemId: order.items[0]!.id,
          partId: purchasePartId,
          quantity,
          unitPriceCents: 252,
        },
      ],
    }),
  });
  expect(purchaseResponse.status).toBe(201);
  const purchase = (await readJson<DataBody<PurchaseOrderDto>>(purchaseResponse)).data;
  const arrivalResponse = await api(
    `/purchase-items/${purchase.items[0]!.id}/arrivals`,
    {
      method: 'POST',
      headers: { 'idempotency-key': `ready-${Date.now()}-${fixtureSequence}` },
      body: JSON.stringify({ quantity }),
    },
    logisticsCookie,
  );
  expect(arrivalResponse.status).toBe(201);
  return { order, orderItemId: order.items[0]!.id };
}

function dispatchBody(orderItemId: string, overrides: Record<string, unknown> = {}) {
  return {
    orderItemId,
    departmentId: prodADepartmentId,
    processName: '电镀',
    quantity: 100,
    processUnitPriceCents: 120,
    unitPriceVisible: true,
    ...overrides,
  };
}

async function dispatch(order: { id: string }, orderItemId: string, overrides: Record<string, unknown> = {}) {
  return api(`/orders/${order.id}/production-orders`, {
    method: 'POST',
    body: JSON.stringify(dispatchBody(orderItemId, overrides)),
  });
}

async function createTask(overrides: Record<string, unknown> = {}) {
  const { order, orderItemId } = await createReadyOrder();
  const response = await dispatch(order, orderItemId, overrides);
  expect(response.status).toBe(201);
  return (await readJson<DataBody<ProductionTaskDto>>(response)).data;
}

function feedback(
  taskId: string,
  key: string,
  body: Record<string, unknown> = { quantity: 100 },
  cookie = proACookie,
) {
  return api(
    `/production-orders/${taskId}/feedbacks`,
    {
      method: 'POST',
      headers: { 'idempotency-key': key },
      body: JSON.stringify(body),
    },
    cookie,
  );
}

describe('production dispatch authorization and readiness', () => {
  it('requires an authenticated administrator and a fully arrived purchase', async () => {
    const { order, orderItemId } = await createReadyOrder();

    const anonymous = await fetch(
      `${server.baseUrl}/api/v1/orders/${order.id}/production-orders`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(dispatchBody(orderItemId)),
      },
    );
    expect(anonymous.status).toBe(401);

    const qc = await api(
      `/orders/${order.id}/production-orders`,
      { method: 'POST', body: JSON.stringify(dispatchBody(orderItemId)) },
      qcCookie,
    );
    expect(qc.status).toBe(403);

    const pending = await createOrder();
    const pendingPurchase = await api(`/orders/${pending.id}/purchase-orders`, {
      method: 'POST',
      body: JSON.stringify({
        supplierId,
        items: [
          {
            orderItemId: pending.items[0]!.id,
            partId: purchasePartId,
            quantity: 100,
            unitPriceCents: 252,
          },
        ],
      }),
    });
    expect(pendingPurchase.status).toBe(201);
    const notReady = await dispatch(pending, pending.items[0]!.id);
    expect(notReady.status).toBe(409);
    const body = (await readJson<ApiErrorBody>(notReady)).error;
    expect(body.code).toBe('PRODUCTION_NOT_READY');
    expect(await prisma.productionOrder.count()).toBe(0);
  });

  it('dispatches one task with product, source and department snapshots', async () => {
    const { order, orderItemId } = await createReadyOrder();
    const response = await dispatch(order, orderItemId);
    expect(response.status).toBe(201);
    const task = (await readJson<DataBody<ProductionTaskDto>>(response)).data;

    expect(task).toMatchObject({
      orderId: order.id,
      orderNo: order.orderNo,
      orderItemId,
      department: { id: prodADepartmentId, code: 'PROD-A' },
      product: { code: 'PART-PROD-FG', name: '生产成品', spec: '成品规格' },
      sourcePart: { code: 'PART-PROD-RM', name: '生产原料', spec: '原料规格' },
      processName: '电镀',
      quantity: 100,
      completedQuantity: 0,
      remainingQuantity: 100,
      status: 'PENDING',
      unitPriceVisible: true,
      processUnitPriceCents: 120,
    });
    expect(task.createdBy).toMatchObject({ id: (await prisma.adminUser.findUniqueOrThrow({ where: { email: 'admin@factory.local' } })).id });

    expect((await prisma.order.findUniqueOrThrow({ where: { id: order.id } })).status).toBe('IN_PRODUCTION');
    expect(await prisma.auditLog.count({ where: { action: 'production.dispatch' } })).toBe(1);
    expect(await prisma.productionOrder.count()).toBe(1);
  });

  it('rejects quantity mismatch, non-production departments, foreign source parts and duplicate dispatch', async () => {
    const { order, orderItemId } = await createReadyOrder();

    const wrongQuantity = await dispatch(order, orderItemId, { quantity: 50 });
    expect(wrongQuantity.status).toBe(400);
    expect((await readJson<ApiErrorBody>(wrongQuantity)).error.code).toBe('PRODUCTION_QUANTITY_MISMATCH');

    const wrongDepartment = await dispatch(order, orderItemId, { departmentId: logDepartmentId });
    expect(wrongDepartment.status).toBe(400);
    expect((await readJson<ApiErrorBody>(wrongDepartment)).error.code).toBe('INVALID_DEPARTMENT');

    const foreignPart = await prisma.part.create({ data: { code: 'PART-X', name: '外部配件', spec: 'X' } });
    const wrongSource = await dispatch(order, orderItemId, { sourcePartId: foreignPart.id });
    expect(wrongSource.status).toBe(400);
    expect((await readJson<ApiErrorBody>(wrongSource)).error.code).toBe('INVALID_SOURCE_PART');

    await prisma.department.update({
      where: { id: prodADepartmentId },
      data: { active: false },
    });
    const inactiveDepartment = await dispatch(order, orderItemId);
    expect(inactiveDepartment.status).toBe(400);
    expect((await readJson<ApiErrorBody>(inactiveDepartment)).error.code).toBe('INVALID_DEPARTMENT');
    await prisma.department.update({
      where: { id: prodADepartmentId },
      data: { active: true },
    });

    expect((await dispatch(order, orderItemId)).status).toBe(201);
    const duplicate = await dispatch(order, orderItemId);
    expect(duplicate.status).toBe(409);
    expect((await readJson<ApiErrorBody>(duplicate)).error.code).toBe('PRODUCTION_ALREADY_EXISTS');
    expect(await prisma.productionOrder.count()).toBe(1);
  });
});

describe('production task visibility', () => {
  it('scopes factory accounts to their own department and hides the price unless enabled', async () => {
    const visible = await createTask();
    const hidden = await createTask({ unitPriceVisible: false, departmentId: prodADepartmentId });

    const ownVisible = await api(`/production-orders/${visible.id}`, {}, proACookie);
    expect(ownVisible.status).toBe(200);
    const visibleData = (await readJson<DataBody<ProductionTaskDto>>(ownVisible)).data;
    expect(visibleData.processUnitPriceCents).toBe(120);

    const ownHidden = await api(`/production-orders/${hidden.id}`, {}, proACookie);
    expect(ownHidden.status).toBe(200);
    expect((await readJson<DataBody<ProductionTaskDto>>(ownHidden)).data.processUnitPriceCents).toBeUndefined();

    const foreign = await api(`/production-orders/${visible.id}`, {}, proBCookie);
    expect(foreign.status).toBe(403);

    const adminHidden = await api(`/production-orders/${hidden.id}`);
    expect((await readJson<DataBody<ProductionTaskDto>>(adminHidden)).data.processUnitPriceCents).toBe(120);

    const myTasks = await api('/tablet/production/my-tasks', {}, proACookie);
    expect(myTasks.status).toBe(200);
    const rows = (await readJson<DataBody<ProductionTaskDto[]>>(myTasks)).data;
    expect(rows).toHaveLength(2);
    const hiddenRow = rows.find((row) => row.id === hidden.id);
    expect(hiddenRow?.processUnitPriceCents).toBeUndefined();
    const foreignTasks = await api('/tablet/production/my-tasks', {}, proBCookie);
    expect((await readJson<DataBody<ProductionTaskDto[]>>(foreignTasks)).data).toHaveLength(0);
  });

  it('shows DISPATCH_PRODUCTION only after all purchases arrive', async () => {
    const { order, orderItemId } = await createReadyOrder();
    const before = await api(`/orders/${order.id}/operation-summary`);
    const beforeSummary = (await readJson<DataBody<OperationSummaryDto>>(before)).data;
    expect(beforeSummary.allowedActions).toEqual(['DISPATCH_PRODUCTION']);

    const dispatched = await dispatch(order, orderItemId);
    expect(dispatched.status).toBe(201);
    const taskOrderSummary = await api(`/orders/${order.id}/operation-summary`);
    const afterSummary = (await readJson<DataBody<OperationSummaryDto>>(taskOrderSummary)).data;
    expect(afterSummary.allowedActions).toEqual([]);
  });
});

describe('production feedbacks', () => {
  it('completes the task in one report and exposes the completion on reload', async () => {
    const task = await createTask();
    const response = await feedback(task.id, 'feedback-full');
    expect(response.status).toBe(201);
    const data = (await readJson<DataBody<ProductionTaskDto>>(response)).data;
    expect(data).toMatchObject({
      id: task.id,
      completedQuantity: 100,
      remainingQuantity: 0,
      status: 'COMPLETED',
    });

    const reloaded = await api(`/production-orders/${task.id}`, {}, proACookie);
    expect((await readJson<DataBody<ProductionTaskDto>>(reloaded)).data).toMatchObject({
      completedQuantity: 100,
      status: 'COMPLETED',
    });
    expect(await prisma.productionFeedback.count()).toBe(1);
    expect(await prisma.auditLog.count({ where: { action: 'production.feedback' } })).toBe(1);

    const summary = await api(`/production-orders/${task.id}/feedbacks`);
    expect((await readJson<DataBody<ProductionFeedbackDto[]>>(summary)).data).toHaveLength(1);
  });

  it('reports partial quantities and refuses to exceed the task', async () => {
    const task = await createTask();

    const partial = await feedback(task.id, 'feedback-partial', { quantity: 40 });
    expect(partial.status).toBe(201);
    expect((await readJson<DataBody<ProductionTaskDto>>(partial)).data).toMatchObject({
      completedQuantity: 40,
      remainingQuantity: 60,
      status: 'IN_PROGRESS',
    });

    const over = await feedback(task.id, 'feedback-over', { quantity: 61 });
    expect(over.status).toBe(409);
    const error = (await readJson<ApiErrorBody>(over)).error;
    expect(error.code).toBe('PRODUCTION_FEEDBACK_EXCEEDS_TASK');
    expect(error.details).toMatchObject({
      taskQuantity: 100,
      alreadyCompleted: 40,
      requested: 61,
      remaining: 60,
    });
    expect(await prisma.productionFeedback.count()).toBe(1);

    const rest = await feedback(task.id, 'feedback-rest', { quantity: 60 });
    expect(rest.status).toBe(201);
    expect((await readJson<DataBody<ProductionTaskDto>>(rest)).data.status).toBe('COMPLETED');

    const afterComplete = await feedback(task.id, 'feedback-after', { quantity: 1 });
    expect(afterComplete.status).toBe(409);
    expect((await readJson<ApiErrorBody>(afterComplete)).error.code).toBe('PRODUCTION_ALREADY_COMPLETED');
    expect(await prisma.productionFeedback.count()).toBe(2);
  });

  it('replays the same key and rejects key reuse with a different body', async () => {
    const task = await createTask();
    const first = await feedback(task.id, 'feedback-idem', { quantity: 100 });
    const firstData = (await readJson<DataBody<ProductionTaskDto>>(first)).data;

    const replay = await feedback(task.id, 'feedback-idem', { quantity: 100 });
    expect(replay.status).toBe(201);
    expect(replay.headers.get('idempotency-replayed')).toBe('true');
    expect((await readJson<DataBody<ProductionTaskDto>>(replay)).data.id).toBe(firstData.id);
    expect(await prisma.productionFeedback.count()).toBe(1);

    const reused = await feedback(task.id, 'feedback-idem', { quantity: 100, note: '不同内容' });
    expect(reused.status).toBe(409);
    expect((await readJson<ApiErrorBody>(reused)).error.code).toBe('IDEMPOTENCY_KEY_REUSED');
  });

  it('rejects another department, non-production roles and missing idempotency keys', async () => {
    const task = await createTask();

    const foreign = await feedback(task.id, 'feedback-foreign', { quantity: 10 }, proBCookie);
    expect(foreign.status).toBe(403);
    expect(await prisma.productionFeedback.count()).toBe(0);

    const admin = await feedback(task.id, 'feedback-admin', { quantity: 10 }, adminCookie);
    expect(admin.status).toBe(403);

    const missing = await api(`/production-orders/${task.id}/feedbacks`, {
      method: 'POST',
      body: JSON.stringify({ quantity: 10 }),
    }, proACookie);
    expect(missing.status).toBe(400);
    expect((await readJson<ApiErrorBody>(missing)).error.code).toBe('IDEMPOTENCY_KEY_REQUIRED');

    const invalid = await feedback(task.id, 'feedback-zero', { quantity: 0 });
    expect(invalid.status).toBe(400);
    expect(await prisma.productionFeedback.count()).toBe(0);
  });

  it('moves completed tasks from my tasks into order history', async () => {
    const task = await createTask();
    const myBefore = await api('/tablet/production/my-tasks', {}, proACookie);
    expect((await readJson<DataBody<ProductionTaskDto[]>>(myBefore)).data.map((row) => row.id)).toContain(task.id);

    expect((await feedback(task.id, 'history-key')).status).toBe(201);

    const myAfter = await api('/tablet/production/my-tasks', {}, proACookie);
    expect((await readJson<DataBody<ProductionTaskDto[]>>(myAfter)).data.map((row) => row.id)).not.toContain(task.id);

    const history = await api('/tablet/production/order-history', {}, proACookie);
    expect((await readJson<DataBody<ProductionTaskDto[]>>(history)).data.map((row) => row.id)).toContain(task.id);
  });
});
