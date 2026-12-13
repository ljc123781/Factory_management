import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { prisma } from '../../src/common/db.js';
import { seedIdentityData } from '../../src/auth/seed.js';
import { SESSION_COOKIE_NAME, createSession } from '../../src/auth/session.js';
import { resetDatabase, startTestServer, type TestServer } from './helper.js';
import {
  readJson,
  type ApiErrorBody,
  type DataBody,
  type PageBody,
} from './http.js';
import type {
  ExceptionOptionDto,
  ExceptionReportDto,
  OrderDto,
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
  adminCookie = `${SESSION_COOKIE_NAME}=${(await createSession(admin.id)).token}`;
  proACookie = `${SESSION_COOKIE_NAME}=${(await createSession(proA.id)).token}`;
  proBCookie = `${SESSION_COOKIE_NAME}=${(await createSession(proB.id)).token}`;
  qcCookie = `${SESSION_COOKIE_NAME}=${(await createSession(qc.id)).token}`;
  logisticsCookie = `${SESSION_COOKIE_NAME}=${(await createSession(logistics.id)).token}`;

  const customer = await prisma.customer.create({
    data: { code: 'CUS-EXC', name: '异常上报客户', contactName: '李经理', phone: '13800000009' },
  });
  const productPart = await prisma.part.create({
    data: { code: 'PART-EXC-FG', name: '异常成品', spec: '成品规格' },
  });
  const purchasePart = await prisma.part.create({
    data: { code: 'PART-EXC-RM', name: '异常原料', spec: '原料规格', unit: '件' },
  });
  const supplier = await prisma.supplier.create({
    data: { code: 'SUP-EXC', name: '异常供应商', contactName: '周经理', phone: '13900000009' },
  });
  customerId = customer.id;
  productPartId = productPart.id;
  purchasePartId = purchasePart.id;
  supplierId = supplier.id;
  prodADepartmentId = (await prisma.department.findUniqueOrThrow({ where: { code: 'PROD-A' } })).id;
  prodBDepartmentId = (await prisma.department.findUniqueOrThrow({ where: { code: 'PROD-B' } })).id;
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
      headers: { 'idempotency-key': `exc-ready-${Date.now()}-${fixtureSequence}` },
      body: JSON.stringify({ quantity }),
    },
    logisticsCookie,
  );
  expect(arrivalResponse.status).toBe(201);
  return { order, orderItemId: order.items[0]!.id };
}

async function createTask(departmentId = prodADepartmentId, processName = '车削') {
  const { order, orderItemId } = await createReadyOrder();
  const response = await api(`/orders/${order.id}/production-orders`, {
    method: 'POST',
    body: JSON.stringify({
      orderItemId,
      departmentId,
      processName,
      quantity: 100,
      processUnitPriceCents: 120,
      unitPriceVisible: true,
    }),
  });
  expect(response.status).toBe(201);
  return { order, task: (await readJson<DataBody<ProductionTaskDto>>(response)).data };
}

function report(body: Record<string, unknown>, cookie = proACookie) {
  return api('/tablet/exceptions', {
    method: 'POST',
    body: JSON.stringify(body),
  }, cookie);
}

describe('exception reporting', () => {
  it('records an own-department task report without changing completion', async () => {
    const { order, task } = await createTask();
    const response = await report({
      orderId: order.id,
      productionOrderId: task.id,
      description: '  刀具崩刃，已停机等待更换  ',
    });

    expect(response.status).toBe(201);
    const created = (await readJson<DataBody<ExceptionReportDto>>(response)).data;
    expect(created).toMatchObject({
      orderId: order.id,
      orderNo: order.orderNo,
      productionOrderId: task.id,
      description: '刀具崩刃，已停机等待更换',
      productionTask: {
        productName: '异常成品',
        processName: '车削',
        departmentName: '生产一部',
      },
      reporter: {
        name: '生产一部员工',
        email: 'pro-a@factory.local',
        role: 'PRODUCTION',
        departmentName: '生产一部',
      },
    });
    expect(created.reporter.id).toBeTruthy();
    expect(created.createdAt).toBeTruthy();

    const ownList = await api('/tablet/exceptions', {}, proACookie);
    expect(ownList.status).toBe(200);
    const own = await readJson<PageBody<ExceptionReportDto>>(ownList);
    expect(own.meta.total).toBe(1);
    expect(own.data[0]!.id).toBe(created.id);

    const adminList = await api('/tablet/exceptions');
    expect(adminList.status).toBe(200);
    expect((await readJson<PageBody<ExceptionReportDto>>(adminList)).data.map((row) => row.id)).toContain(created.id);

    const audits = await prisma.auditLog.findMany({
      where: { action: 'exception.report', resourceId: created.id },
    });
    expect(audits).toHaveLength(1);
    expect(audits[0]!.actorId).toBeTruthy();

    const after = await prisma.productionOrder.findUniqueOrThrow({ where: { id: task.id } });
    expect(after.status).toBe('PENDING');
    const reported = await prisma.productionFeedback.aggregate({
      where: { productionOrderId: task.id },
      _sum: { quantity: true },
    });
    expect(reported._sum.quantity ?? 0).toBe(0);
    const orderAfter = await prisma.order.findUniqueOrThrow({ where: { id: order.id } });
    expect(orderAfter.status).toBe('IN_PRODUCTION');

    const detail = await api(`/tablet/exceptions/${created.id}`);
    expect(detail.status).toBe(200);
    expect((await readJson<DataBody<ExceptionReportDto>>(detail)).data.id).toBe(created.id);
  });

  it('rejects cross-department task links, mismatched orders and non-production task links', async () => {
    const taskA = await createTask(prodADepartmentId, '车削');
    const taskB = await createTask(prodBDepartmentId, '铣削');

    const cross = await report({
      orderId: taskB.order.id,
      productionOrderId: taskB.task.id,
      description: '跨部门尝试上报',
    });
    expect(cross.status).toBe(403);
    expect((await readJson<ApiErrorBody>(cross)).error.code).toBe('EXCEPTION_TASK_FORBIDDEN');

    const mismatch = await report({
      orderId: taskA.order.id,
      productionOrderId: taskB.task.id,
      description: '任务与订单不匹配',
    });
    expect(mismatch.status).toBe(400);
    expect((await readJson<ApiErrorBody>(mismatch)).error.code).toBe('EXCEPTION_TASK_ORDER_MISMATCH');

    const nonProduction = await report(
      {
        orderId: taskA.order.id,
        productionOrderId: taskA.task.id,
        description: '物流人员关联生产任务',
      },
      logisticsCookie,
    );
    expect(nonProduction.status).toBe(403);
    expect((await readJson<ApiErrorBody>(nonProduction)).error.code).toBe('EXCEPTION_TASK_FORBIDDEN');

    expect(await prisma.exceptionReport.count()).toBe(0);
  });

  it('validates description and referenced records', async () => {
    const { order, task } = await createTask();

    const short = await report({
      orderId: order.id,
      productionOrderId: task.id,
      description: '  短  ',
    });
    expect(short.status).toBe(400);
    expect((await readJson<ApiErrorBody>(short)).error.code).toBe('VALIDATION_ERROR');

    const missingOrder = await report({
      orderId: '00000000-0000-4000-8000-000000000000',
      description: '订单不存在测试',
    });
    expect(missingOrder.status).toBe(404);

    const missingTask = await report({
      orderId: order.id,
      productionOrderId: '00000000-0000-4000-8000-000000000000',
      description: '任务不存在测试',
    });
    expect(missingTask.status).toBe(404);

    expect(await prisma.exceptionReport.count()).toBe(0);
  });

  it('isolates site reports by reporter while admin can read all', async () => {
    const { order, task } = await createTask();
    const created = (await readJson<DataBody<ExceptionReportDto>>(await report({
      orderId: order.id,
      productionOrderId: task.id,
      description: '一部设备异响',
    }))).data;

    const proBList = await api('/tablet/exceptions', {}, proBCookie);
    expect(proBList.status).toBe(200);
    expect((await readJson<PageBody<ExceptionReportDto>>(proBList)).meta.total).toBe(0);

    const proBDetail = await api(`/tablet/exceptions/${created.id}`, {}, proBCookie);
    expect(proBDetail.status).toBe(404);

    const adminDetail = await api(`/tablet/exceptions/${created.id}`);
    expect(adminDetail.status).toBe(200);
    expect((await readJson<DataBody<ExceptionReportDto>>(adminDetail)).data.reporter.email).toBe('pro-a@factory.local');
  });

  it('lets other site roles report order-level and rejects admin/anonymous writes', async () => {
    const { order } = await createTask();

    const logistics = await report(
      { orderId: order.id, description: '外包装到货破损，需补发' },
      logisticsCookie,
    );
    expect(logistics.status).toBe(201);
    const logisticsRow = (await readJson<DataBody<ExceptionReportDto>>(logistics)).data;
    expect(logisticsRow.productionOrderId).toBeNull();
    expect(logisticsRow.productionTask).toBeNull();
    expect(logisticsRow.reporter.role).toBe('LOGISTICS');

    const admin = await report(
      { orderId: order.id, description: '管理员不应上报' },
      adminCookie,
    );
    expect(admin.status).toBe(403);

    const anonymous = await fetch(`${server.baseUrl}/api/v1/tablet/exceptions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ orderId: order.id, description: '匿名尝试上报' }),
    });
    expect(anonymous.status).toBe(401);

    const qcList = await api('/tablet/exceptions', {}, qcCookie);
    expect(qcList.status).toBe(200);
    expect((await readJson<PageBody<ExceptionReportDto>>(qcList)).meta.total).toBe(0);
  });

  it('offers only own-department tasks to production and hides task links from other roles', async () => {
    const taskA = await createTask(prodADepartmentId, '车削');
    await createTask(prodBDepartmentId, '铣削');

    const proAOptions = await api('/tablet/exceptions/options', {}, proACookie);
    expect(proAOptions.status).toBe(200);
    const proA = (await readJson<DataBody<ExceptionOptionDto[]>>(proAOptions)).data;
    expect(proA).toHaveLength(1);
    expect(proA[0]!.id).toBe(taskA.order.id);
    expect(proA[0]!.productionTask).toMatchObject({
      id: taskA.task.id,
      processName: '车削',
      departmentName: '生产一部',
    });

    const logisticsOptions = await api('/tablet/exceptions/options', {}, logisticsCookie);
    expect(logisticsOptions.status).toBe(200);
    const logistics = (await readJson<DataBody<ExceptionOptionDto[]>>(logisticsOptions)).data;
    expect(logistics).toHaveLength(2);
    expect(logistics.every((row) => row.productionTask === null)).toBe(true);

    const proBOptions = await api('/tablet/exceptions/options', {}, proBCookie);
    const proB = (await readJson<DataBody<ExceptionOptionDto[]>>(proBOptions)).data;
    expect(proB).toHaveLength(1);
    expect(proB[0]!.productionTask!.departmentName).toBe('生产二部');
  });
});
