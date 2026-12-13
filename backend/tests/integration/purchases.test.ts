import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { prisma } from '../../src/common/db.js';
import { seedIdentityData } from '../../src/auth/seed.js';
import { SESSION_COOKIE_NAME, createSession } from '../../src/auth/session.js';
import { resetDatabase, startTestServer, type TestServer } from './helper.js';
import { readJson, type ApiErrorBody, type DataBody } from './http.js';
import type { OperationSummaryDto, OrderDto, PurchaseOrderDto } from './contracts.js';

let server: TestServer;
let adminCookie: string;
let qcCookie: string;
let customerId: string;
let productPartId: string;
let purchasePartId: string;
let supplierId: string;

beforeAll(async () => {
  server = await startTestServer();
});

afterAll(async () => {
  await server.close();
});

beforeEach(async () => {
  await resetDatabase();
  await seedIdentityData(prisma);
  const admin = await prisma.adminUser.findUniqueOrThrow({ where: { email: 'admin@factory.local' } });
  const qc = await prisma.adminUser.findUniqueOrThrow({ where: { email: 'qc@factory.local' } });
  adminCookie = `${SESSION_COOKIE_NAME}=${(await createSession(admin.id)).token}`;
  qcCookie = `${SESSION_COOKIE_NAME}=${(await createSession(qc.id)).token}`;

  const customer = await prisma.customer.create({
    data: { code: 'CUS-PO', name: '采购客户', contactName: '李经理', phone: '13800000003' },
  });
  const productPart = await prisma.part.create({
    data: { code: 'PART-FG', name: '成品', spec: '成品规格' },
  });
  const purchasePart = await prisma.part.create({
    data: { code: 'PART-RM', name: '原料', spec: '原料规格', unit: '件' },
  });
  const supplier = await prisma.supplier.create({
    data: { code: 'SUP-PO', name: '采购供应商', contactName: '赵经理', phone: '13900000000' },
  });
  customerId = customer.id;
  productPartId = productPart.id;
  purchasePartId = purchasePart.id;
  supplierId = supplier.id;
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

function purchaseBody(orderItemId: string, overrides: Record<string, unknown> = {}) {
  return {
    supplierId,
    remark: '首采',
    items: [
      {
        orderItemId,
        partId: purchasePartId,
        quantity: 100,
        unitPriceCents: 252,
      },
    ],
    ...overrides,
  };
}

async function createPurchase(orderId: string, orderItemId: string, overrides: Record<string, unknown> = {}) {
  return api(`/orders/${orderId}/purchase-orders`, {
    method: 'POST',
    body: JSON.stringify(purchaseBody(orderItemId, overrides)),
  });
}

describe('purchase authorization', () => {
  it('rejects anonymous and non-admin callers', async () => {
    const order = await createOrder();
    const anonymous = await fetch(`${server.baseUrl}/api/v1/orders/${order.id}/purchase-orders`);
    expect(anonymous.status).toBe(401);

    const qcWithCookie = await api(`/orders/${order.id}/purchase-orders`, {}, qcCookie);
    expect(qcWithCookie.status).toBe(403);
  });
});

describe('POST /orders/:id/purchase-orders', () => {
  it('creates one purchase with snapshots, exact cost and order status transition', async () => {
    const order = await createOrder();
    const response = await createPurchase(order.id, order.items[0]!.id);
    expect(response.status).toBe(201);
    const purchase = (await readJson<DataBody<PurchaseOrderDto>>(response)).data;

    expect(purchase.purchaseNo).toMatch(/^PO-\d{8}-0001$/);
    expect(purchase.order).toMatchObject({ id: order.id, orderNo: order.orderNo });
    expect(purchase.supplier).toMatchObject({
      id: supplierId,
      code: 'SUP-PO',
      name: '采购供应商',
      contactName: '赵经理',
      phone: '13900000000',
    });
    expect(purchase.totalAmountCents).toBe(25_200);
    expect(purchase.items).toHaveLength(1);
    expect(purchase.items[0]!).toMatchObject({
      orderItemId: order.items[0]!.id,
      partId: purchasePartId,
      partCode: 'PART-RM',
      partName: '原料',
      partSpec: '原料规格',
      partUnit: '件',
      quantity: 100,
      unitPriceCents: 252,
      lineAmountCents: 25_200,
    });

    const reloaded = await prisma.order.findUniqueOrThrow({ where: { id: order.id } });
    expect(reloaded.status).toBe('PURCHASING');
    expect(await prisma.auditLog.count({ where: { action: 'purchase.create' } })).toBe(1);
  });

  it('rejects a second purchase for the same order without adding items', async () => {
    const order = await createOrder();
    expect((await createPurchase(order.id, order.items[0]!.id)).status).toBe(201);

    const duplicate = await createPurchase(order.id, order.items[0]!.id);
    expect(duplicate.status).toBe(409);
    expect((await readJson<ApiErrorBody>(duplicate)).error.code).toBe('PURCHASE_ALREADY_EXISTS');
    expect(await prisma.purchaseOrder.count()).toBe(1);
    expect(await prisma.purchaseItem.count()).toBe(1);
  });

  it('rejects an order item id that belongs to another order and leaves no partial rows', async () => {
    const first = await createOrder();
    const second = await createOrder(50);

    const response = await createPurchase(first.id, second.items[0]!.id);
    expect(response.status).toBe(400);
    expect((await readJson<ApiErrorBody>(response)).error.code).toBe('ORDER_ITEM_NOT_IN_ORDER');
    expect(await prisma.purchaseOrder.count()).toBe(0);
    expect(await prisma.purchaseItem.count()).toBe(0);
  });

  it('rejects inactive supplier or part selections', async () => {
    const order = await createOrder();
    await prisma.supplier.update({ where: { id: supplierId }, data: { active: false } });

    const inactiveSupplier = await createPurchase(order.id, order.items[0]!.id);
    expect(inactiveSupplier.status).toBe(400);
    expect((await readJson<ApiErrorBody>(inactiveSupplier)).error.code).toBe('INVALID_SUPPLIER');

    await prisma.supplier.update({ where: { id: supplierId }, data: { active: true } });
    await prisma.part.update({ where: { id: purchasePartId }, data: { active: false } });
    const inactivePart = await createPurchase(order.id, order.items[0]!.id);
    expect(inactivePart.status).toBe(400);
    expect((await readJson<ApiErrorBody>(inactivePart)).error.code).toBe('INVALID_PART');
    expect(await prisma.purchaseOrder.count()).toBe(0);
  });

  it('rejects non-positive quantity and negative price', async () => {
    const order = await createOrder();
    const zero = await createPurchase(order.id, order.items[0]!.id, {
      items: [
        {
          orderItemId: order.items[0]!.id,
          partId: purchasePartId,
          quantity: 0,
          unitPriceCents: 252,
        },
      ],
    });
    expect(zero.status).toBe(400);

    const negative = await createPurchase(order.id, order.items[0]!.id, {
      items: [
        {
          orderItemId: order.items[0]!.id,
          partId: purchasePartId,
          quantity: 10,
          unitPriceCents: -1,
        },
      ],
    });
    expect(negative.status).toBe(400);
    expect(await prisma.purchaseOrder.count()).toBe(0);
  });

  it('keeps supplier and part snapshots after master data rename', async () => {
    const order = await createOrder();
    const response = await createPurchase(order.id, order.items[0]!.id);
    const purchase = (await readJson<DataBody<PurchaseOrderDto>>(response)).data;

    await prisma.supplier.update({ where: { id: supplierId }, data: { name: '供应商新名称' } });
    await prisma.part.update({ where: { id: purchasePartId }, data: { name: '新原料名' } });

    const detail = await api(`/purchase-orders/${purchase.id}`);
    expect(detail.status).toBe(200);
    const data = (await readJson<DataBody<PurchaseOrderDto>>(detail)).data;
    expect(data.supplier.name).toBe('采购供应商');
    expect(data.items[0]!.partName).toBe('原料');
  });
});

describe('purchase read APIs', () => {
  it('lists purchases by order and returns detail', async () => {
    const order = await createOrder();
    const created = (await readJson<DataBody<PurchaseOrderDto>>(
      await createPurchase(order.id, order.items[0]!.id),
    )).data;

    const list = await api(`/orders/${order.id}/purchase-orders`);
    expect(list.status).toBe(200);
    const rows = (await readJson<DataBody<PurchaseOrderDto[]>>(list)).data;
    expect(rows).toHaveLength(1);
    expect(rows[0]!.id).toBe(created.id);

    const detail = await api(`/purchase-orders/${created.id}`);
    expect(detail.status).toBe(200);
    expect((await readJson<DataBody<PurchaseOrderDto>>(detail)).data.purchaseNo).toBe(created.purchaseNo);
  });

  it('reports purchased quantity in the order operation summary', async () => {
    const order = await createOrder();
    await createPurchase(order.id, order.items[0]!.id);

    const response = await api(`/orders/${order.id}/operation-summary`);
    expect(response.status).toBe(200);
    const summary = (await readJson<DataBody<OperationSummaryDto>>(response)).data;
    expect(summary.status).toBe('PURCHASING');
    expect(summary.perItem[0]!).toMatchObject({
      itemId: order.items[0]!.id,
      ordered: 100,
      purchased: 100,
      arrived: 0,
    });
    expect(summary.allowedActions).toEqual(['RECEIVE_PURCHASE']);
  });

  it('returns 404 for an unknown purchase order', async () => {
    const response = await api('/purchase-orders/00000000-0000-4000-8000-000000000000');
    expect(response.status).toBe(404);
  });
});
