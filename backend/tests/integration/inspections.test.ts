import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { prisma } from '../../src/common/db.js';
import { seedIdentityData } from '../../src/auth/seed.js';
import { SESSION_COOKIE_NAME, createSession } from '../../src/auth/session.js';
import { resetDatabase, startTestServer, type TestServer } from './helper.js';
import { readJson, type ApiErrorBody, type DataBody } from './http.js';
import type {
  InspectionDto,
  OperationSummaryDto,
  OrderDto,
  ProductionTaskDto,
  PurchaseOrderDto,
} from './contracts.js';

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
    data: { code: 'CUS-QC', name: '质检客户', contactName: '李经理', phone: '13800000006' },
  });
  const productPart = await prisma.part.create({
    data: { code: 'PART-QC-FG', name: '质检成品', spec: '成品规格' },
  });
  const purchasePart = await prisma.part.create({
    data: { code: 'PART-QC-RM', name: '质检原料', spec: '原料规格', unit: '件' },
  });
  const supplier = await prisma.supplier.create({
    data: { code: 'SUP-QC', name: '质检供应商', contactName: '周经理', phone: '13900000003' },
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
      headers: { 'idempotency-key': `qc-ready-${Date.now()}-${fixtureSequence}` },
      body: JSON.stringify({ quantity }),
    },
    logisticsCookie,
  );
  expect(arrivalResponse.status).toBe(201);
  return { order, orderItemId: order.items[0]!.id };
}

async function dispatchProduction(order: { id: string }, orderItemId: string, quantity = 100) {
  const response = await api(`/orders/${order.id}/production-orders`, {
    method: 'POST',
    body: JSON.stringify({
      orderItemId,
      departmentId: prodADepartmentId,
      processName: '车削',
      quantity,
      processUnitPriceCents: 120,
      unitPriceVisible: true,
    }),
  });
  expect(response.status).toBe(201);
  return (await readJson<DataBody<ProductionTaskDto>>(response)).data;
}

async function reportFull(taskId: string, quantity = 100) {
  const response = await api(
    `/production-orders/${taskId}/feedbacks`,
    {
      method: 'POST',
      headers: { 'idempotency-key': `qc-feedback-${Date.now()}-${fixtureSequence}` },
      body: JSON.stringify({ quantity }),
    },
    proACookie,
  );
  expect(response.status).toBe(201);
}

async function completedProduction() {
  const { order, orderItemId } = await createReadyOrder();
  const task = await dispatchProduction(order, orderItemId);
  await reportFull(task.id);
  return { order, task };
}

async function dispatchInspection(orderId: string, taskId: string, quantity = 100) {
  return api(`/orders/${orderId}/inspections`, {
    method: 'POST',
    body: JSON.stringify({ productionOrderId: taskId, quantity }),
  });
}

async function createInspection() {
  const { order, task } = await completedProduction();
  const response = await dispatchInspection(order.id, task.id);
  expect(response.status).toBe(201);
  return { order, task, inspection: (await readJson<DataBody<InspectionDto>>(response)).data };
}

async function recordResult(
  inspectionId: string,
  body: Record<string, unknown>,
  cookie = qcCookie,
) {
  return api(
    `/inspections/${inspectionId}/results`,
    { method: 'POST', body: JSON.stringify(body) },
    cookie,
  );
}

describe('quality inspection', () => {
  it('requires authentication and the QC role to record results', async () => {
    const { order, task } = await completedProduction();
    const inspectionResponse = await dispatchInspection(order.id, task.id);
    const inspection = (await readJson<DataBody<InspectionDto>>(inspectionResponse)).data;

    const anonymous = await api('/inspections/pending', {}, '');
    expect(anonymous.status).toBe(401);

    const packPending = await api('/inspections/pending', {}, packCookie);
    expect(packPending.status).toBe(403);

    const packRecord = await recordResult(
      inspection.id,
      {
        inspectedQuantity: 100,
        qualifiedQuantity: 100,
        unqualifiedQuantity: 0,
      },
      packCookie,
    );
    expect(packRecord.status).toBe(403);

    const qcRecord = await recordResult(inspection.id, {
      inspectedQuantity: 100,
      qualifiedQuantity: 100,
      unqualifiedQuantity: 0,
    });
    expect(qcRecord.status).toBe(201);

    const qcDecision = await api(`/inspections/${inspection.id}/decision`, {
      method: 'POST',
      body: JSON.stringify({ decision: 'PASS' }),
    }, qcCookie);
    expect(qcDecision.status).toBe(403);
  });

  it('rejects inspection dispatch before production is complete', async () => {
    const { order, orderItemId } = await createReadyOrder();
    const task = await dispatchProduction(order, orderItemId);
    const response = await dispatchInspection(order.id, task.id);
    expect(response.status).toBe(409);
    expect((await readJson<ApiErrorBody>(response)).error.code).toBe('PRODUCTION_NOT_COMPLETED');
  });

  it('dispatches one inspection and moves the order to PENDING_QC', async () => {
    const { order, task } = await completedProduction();
    const response = await dispatchInspection(order.id, task.id);
    expect(response.status).toBe(201);
    const inspection = (await readJson<DataBody<InspectionDto>>(response)).data;
    expect(inspection).toMatchObject({
      orderId: order.id,
      productionOrderId: task.id,
      status: 'PENDING',
      quantity: 100,
      passedQuantity: 0,
      decision: null,
    });

    const reloaded = await prisma.order.findUniqueOrThrow({ where: { id: order.id } });
    expect(reloaded.status).toBe('PENDING_QC');

    const duplicate = await dispatchInspection(order.id, task.id);
    expect(duplicate.status).toBe(409);
    expect((await readJson<ApiErrorBody>(duplicate)).error.code).toBe('INSPECTION_ALREADY_EXISTS');

    const audit = await prisma.auditLog.findFirst({
      where: { action: 'inspection.dispatch', resourceId: inspection.id },
    });
    expect(audit).not.toBeNull();
  });

  it('rejects mismatched, over-limit and unqualified quantities', async () => {
    const { inspection } = await createInspection();

    const mismatch = await recordResult(inspection.id, {
      inspectedQuantity: 100,
      qualifiedQuantity: 90,
      unqualifiedQuantity: 5,
    });
    expect(mismatch.status).toBe(400);
    expect((await readJson<ApiErrorBody>(mismatch)).error.code).toBe('INSPECTION_QUANTITY_MISMATCH');

    const over = await recordResult(inspection.id, {
      inspectedQuantity: 101,
      qualifiedQuantity: 101,
      unqualifiedQuantity: 0,
    });
    expect(over.status).toBe(400);
    expect((await readJson<ApiErrorBody>(over)).error.code).toBe('INSPECTION_EXCEEDS_DISPATCH');

    const unqualified = await recordResult(inspection.id, {
      inspectedQuantity: 100,
      qualifiedQuantity: 70,
      unqualifiedQuantity: 30,
    });
    expect(unqualified.status).toBe(400);
    expect((await readJson<ApiErrorBody>(unqualified)).error.code).toBe('UNQUALIFIED_NOT_SUPPORTED');

    const stillPending = await prisma.inspection.findUniqueOrThrow({ where: { id: inspection.id } });
    expect(stillPending.status).toBe('PENDING');
  });

  it('records the QC result but does not release quantity before the decision', async () => {
    const { order, inspection } = await createInspection();
    const response = await recordResult(inspection.id, {
      inspectedQuantity: 100,
      qualifiedQuantity: 100,
      unqualifiedQuantity: 0,
      note: '外观与尺寸合格',
    });
    expect(response.status).toBe(201);
    const recorded = (await readJson<DataBody<InspectionDto>>(response)).data;
    expect(recorded.status).toBe('RECORDED');
    expect(recorded.passedQuantity).toBe(0);
    expect(recorded.result).toMatchObject({ inspectedQuantity: 100, qualifiedQuantity: 100 });

    const orderAfterRecord = await prisma.order.findUniqueOrThrow({ where: { id: order.id } });
    expect(orderAfterRecord.status).toBe('PENDING_QC');

    const summary = await api(`/orders/${order.id}/operation-summary`);
    const summaryBody = (await readJson<DataBody<OperationSummaryDto>>(summary)).data;
    expect(summaryBody.perItem[0]!.passed).toBe(0);
    expect(summaryBody.allowedActions).toContain('DECIDE_QC');

    const second = await recordResult(inspection.id, {
      inspectedQuantity: 100,
      qualifiedQuantity: 100,
      unqualifiedQuantity: 0,
    });
    expect(second.status).toBe(409);
    expect((await readJson<ApiErrorBody>(second)).error.code).toBe('INSPECTION_ALREADY_RECORDED');
  });

  it('administrator PASS releases the quantity and repeated PASS does not add it again', async () => {
    const { order, inspection } = await createInspection();
    await recordResult(inspection.id, {
      inspectedQuantity: 100,
      qualifiedQuantity: 100,
      unqualifiedQuantity: 0,
    });

    const pass = await api(`/inspections/${inspection.id}/decision`, {
      method: 'POST',
      body: JSON.stringify({ decision: 'PASS' }),
    });
    expect(pass.status).toBe(200);
    const passed = (await readJson<DataBody<InspectionDto>>(pass)).data;
    expect(passed).toMatchObject({ status: 'PASSED', decision: 'PASS', passedQuantity: 100 });

    const reloaded = await prisma.order.findUniqueOrThrow({ where: { id: order.id } });
    expect(reloaded.status).toBe('QC_DONE');

    const repeat = await api(`/inspections/${inspection.id}/decision`, {
      method: 'POST',
      body: JSON.stringify({ decision: 'PASS' }),
    });
    expect(repeat.status).toBe(200);
    expect((await readJson<DataBody<InspectionDto>>(repeat)).data.passedQuantity).toBe(100);

    const summary = await api(`/orders/${order.id}/operation-summary`);
    const summaryBody = (await readJson<DataBody<OperationSummaryDto>>(summary)).data;
    expect(summaryBody.perItem[0]!.passed).toBe(100);
    expect(summaryBody.allowedActions).not.toContain('DECIDE_QC');

    const audits = await prisma.auditLog.count({
      where: { action: 'inspection.pass', resourceId: inspection.id },
    });
    expect(audits).toBe(1);
  });

  it('rejects REWORK and SCRAP explicitly in the M scope', async () => {
    const { inspection } = await createInspection();
    await recordResult(inspection.id, {
      inspectedQuantity: 100,
      qualifiedQuantity: 100,
      unqualifiedQuantity: 0,
    });

    for (const decision of ['REWORK', 'SCRAP']) {
      const response = await api(`/inspections/${inspection.id}/decision`, {
        method: 'POST',
        body: JSON.stringify({ decision }),
      });
      expect(response.status).toBe(400);
      expect((await readJson<ApiErrorBody>(response)).error.code).toBe('DECISION_NOT_SUPPORTED');
    }
  });

  it('rejects PASS before QC records a result', async () => {
    const { inspection } = await createInspection();
    const response = await api(`/inspections/${inspection.id}/decision`, {
      method: 'POST',
      body: JSON.stringify({ decision: 'PASS' }),
    });
    expect(response.status).toBe(409);
    expect((await readJson<ApiErrorBody>(response)).error.code).toBe('INSPECTION_NOT_RECORDED');
  });

  it('validates dispatch quantity, ownership and order state', async () => {
    const { order, task } = await completedProduction();

    const mismatch = await dispatchInspection(order.id, task.id, 99);
    expect(mismatch.status).toBe(400);
    expect((await readJson<ApiErrorBody>(mismatch)).error.code).toBe('INSPECTION_QUANTITY_MISMATCH');

    const second = await completedProduction();
    const notOwned = await dispatchInspection(order.id, second.task.id);
    expect(notOwned.status).toBe(400);
    expect((await readJson<ApiErrorBody>(notOwned)).error.code).toBe('INVALID_PRODUCTION_ORDER');

    await prisma.order.update({ where: { id: order.id }, data: { status: 'PURCHASING' } });
    const notReady = await dispatchInspection(order.id, task.id);
    expect(notReady.status).toBe(409);
    expect((await readJson<ApiErrorBody>(notReady)).error.code).toBe('ORDER_NOT_INSPECTABLE');
  });

  it('lists pending inspections only for QC and exposes the inspection detail', async () => {
    const { inspection, order } = await createInspection();

    const pending = await api('/inspections/pending', {}, qcCookie);
    expect(pending.status).toBe(200);
    const pendingBody = (await readJson<DataBody<InspectionDto[]>>(pending)).data;
    expect(pendingBody).toHaveLength(1);
    expect(pendingBody[0]).toMatchObject({
      id: inspection.id,
      orderNo: order.orderNo,
      status: 'PENDING',
    });

    const adminPending = await api('/inspections/pending');
    expect(adminPending.status).toBe(403);

    const detail = await api(`/inspections/${inspection.id}`, {}, qcCookie);
    expect(detail.status).toBe(200);
    expect((await readJson<DataBody<InspectionDto>>(detail)).data.quantity).toBe(100);
  });

  it('enforces the database quantity-sum constraint', async () => {
    const { inspection } = await createInspection();
    await expect(
      prisma.inspectionResult.create({
        data: {
          inspectionId: inspection.id,
          inspectedQuantity: 100,
          qualifiedQuantity: 70,
          unqualifiedQuantity: 20,
          recordedById: (await prisma.adminUser.findUniqueOrThrow({ where: { email: 'qc@factory.local' } })).id,
        },
      }),
    ).rejects.toThrow();
  });
});
