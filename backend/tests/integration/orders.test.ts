import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { prisma } from '../../src/common/db.js';
import { seedIdentityData } from '../../src/auth/seed.js';
import { SESSION_COOKIE_NAME, createSession } from '../../src/auth/session.js';
import { resetDatabase, startTestServer, type TestServer } from './helper.js';
import { readJson, type ApiErrorBody, type DataBody } from './http.js';
import type {
  OperationSummaryDto,
  OrderDetailDto,
  OrderDto,
  OrderListBody,
} from './contracts.js';

let server: TestServer;
let adminCookie: string;
let qcCookie: string;
let customerId: string;
let partId: string;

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
    data: { code: 'CUS-ORDER', name: '订单客户', contactName: '王经理', phone: '13800000002' },
  });
  const part = await prisma.part.create({
    data: { code: 'PART-ORDER', name: '订单产品', spec: '100x50' },
  });
  customerId = customer.id;
  partId = part.id;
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

function orderBody(overrides: Record<string, unknown> = {}) {
  return {
    customerId,
    dueDate: '2026-12-01',
    remark: '首单',
    items: [{ partId, quantity: 100, unitPriceCents: 1250 }],
    ...overrides,
  };
}

async function createOrder(overrides: Record<string, unknown> = {}) {
  const response = await api('/orders', { method: 'POST', body: JSON.stringify(orderBody(overrides)) });
  expect(response.status).toBe(201);
  return (await readJson<DataBody<OrderDto>>(response)).data;
}

describe('order authorization', () => {
  it('rejects anonymous callers', async () => {
    const response = await fetch(`${server.baseUrl}/api/v1/orders`);
    expect(response.status).toBe(401);
  });

  it('rejects non-admin roles for create and read', async () => {
    const create = await api('/orders', { method: 'POST', body: JSON.stringify(orderBody()) }, qcCookie);
    expect(create.status).toBe(403);
    const list = await api('/orders', {}, qcCookie);
    expect(list.status).toBe(403);
  });
});

describe('POST /orders', () => {
  it('creates an order with number, snapshots and exact cents', async () => {
    const order = await createOrder();

    expect(order.orderNo).toMatch(/^ORD-\d{8}-0001$/);
    expect(order.status).toBe('PENDING_PURCHASE');
    expect(order.customer).toMatchObject({
      id: customerId,
      code: 'CUS-ORDER',
      name: '订单客户',
      contactName: '王经理',
    });
    expect(order.totalAmountCents).toBe(125_000);
    expect(order.items).toHaveLength(1);
    expect(order.items[0]!).toMatchObject({
      partId,
      productCode: 'PART-ORDER',
      productName: '订单产品',
      productSpec: '100x50',
      quantity: 100,
      unitPriceCents: 1250,
      lineAmountCents: 125_000,
    });
    expect(order.dueDate).toBe('2026-11-30T16:00:00.000Z');

    const audit = await prisma.auditLog.findFirstOrThrow({
      where: { action: 'order.create', resourceId: order.id },
    });
    expect(audit.result).toBe('SUCCESS');
    const after = audit.after as { orderNo?: string } | null;
    expect(after?.orderNo).toBe(order.orderNo);
  });

  it('rejects zero, negative and fractional quantities and bad prices without writing', async () => {
    for (const quantity of [0, -1, 1.5]) {
      const response = await api('/orders', {
        method: 'POST',
        body: JSON.stringify(orderBody({ items: [{ partId, quantity, unitPriceCents: 1250 }] })),
      });
      expect(response.status).toBe(400);
    }
    for (const unitPriceCents of [-1, 1.5]) {
      const response = await api('/orders', {
        method: 'POST',
        body: JSON.stringify(orderBody({ items: [{ partId, quantity: 1, unitPriceCents }] })),
      });
      expect(response.status).toBe(400);
    }
    await expect(prisma.order.count()).resolves.toBe(0);
    await expect(prisma.orderItem.count()).resolves.toBe(0);
  });

  it('rejects unknown or inactive master data and invalid dates', async () => {
    const unknownCustomer = await api('/orders', {
      method: 'POST',
      body: JSON.stringify(orderBody({ customerId: '00000000-0000-4000-8000-000000000000' })),
    });
    expect(unknownCustomer.status).toBe(400);
    expect((await readJson<ApiErrorBody>(unknownCustomer)).error.code).toBe('INVALID_CUSTOMER');

    await prisma.customer.update({ where: { id: customerId }, data: { active: false, deletedAt: new Date() } });
    const inactiveCustomer = await api('/orders', { method: 'POST', body: JSON.stringify(orderBody()) });
    expect(inactiveCustomer.status).toBe(400);
    expect((await readJson<ApiErrorBody>(inactiveCustomer)).error.code).toBe('INVALID_CUSTOMER');

    for (const dueDate of ['2026-02-31', '2026-13-01', '12/01/2026']) {
      const response = await api('/orders', {
        method: 'POST',
        body: JSON.stringify(orderBody({ dueDate })),
      });
      expect(response.status).toBe(400);
    }
    await expect(prisma.order.count()).resolves.toBe(0);
  });

  it('enforces the M single-line rule', async () => {
    const response = await api('/orders', {
      method: 'POST',
      body: JSON.stringify(
        orderBody({
          items: [
            { partId, quantity: 1, unitPriceCents: 1 },
            { partId, quantity: 2, unitPriceCents: 1 },
          ],
        }),
      ),
    });
    expect(response.status).toBe(400);
  });

  it('allocates different numbers for concurrent creates', async () => {
    const results = await Promise.all(
      Array.from({ length: 5 }, () =>
        api('/orders', { method: 'POST', body: JSON.stringify(orderBody()) }),
      ),
    );
    const numbers = await Promise.all(
      results.map(async (response) => {
        expect(response.status).toBe(201);
        return (await readJson<DataBody<OrderDto>>(response)).data.orderNo;
      }),
    );
    expect(new Set(numbers).size).toBe(5);
  });
});

describe('order reads', () => {
  it('lists with stable pagination and filters', async () => {
    await createOrder({ dueDate: '2026-12-01' });
    await createOrder({ dueDate: '2026-12-02' });
    await createOrder({ dueDate: '2026-12-03' });

    const first = await api('/orders?page=1&pageSize=2');
    expect(first.status).toBe(200);
    const firstBody = await readJson<OrderListBody>(first);
    expect(firstBody.pagination).toMatchObject({ page: 1, pageSize: 2, total: 3, totalPages: 2 });
    expect(firstBody.data).toHaveLength(2);
    expect(firstBody.data[0]!.createdAt >= firstBody.data[1]!.createdAt).toBe(true);

    const second = await api('/orders?page=2&pageSize=2');
    const secondBody = await readJson<OrderListBody>(second);
    expect(secondBody.data).toHaveLength(1);
    const ids = new Set([...firstBody.data, ...secondBody.data].map((row) => row.id));
    expect(ids.size).toBe(3);

    const search = await api('/orders?search=订单客户');
    expect((await readJson<OrderListBody>(search)).pagination.total).toBe(3);

    const completed = await api('/orders?status=COMPLETED');
    const completedBody = await readJson<OrderListBody>(completed);
    expect(completedBody.pagination.total).toBe(0);
    expect(completedBody.data).toEqual([]);
  });

  it('returns detail and operation summary, and a 404 for unknown ids', async () => {
    const order = await createOrder();
    const detail = await api(`/orders/${order.id}`);
    expect(detail.status).toBe(200);
    const detailBody = (await readJson<DataBody<OrderDetailDto>>(detail)).data;
    expect(detailBody.createdBy).toMatchObject({ email: 'admin@factory.local' });

    const summary = await api(`/orders/${order.id}/operation-summary`);
    const summaryBody = (await readJson<DataBody<OperationSummaryDto>>(summary)).data;
    expect(summaryBody).toMatchObject({
      orderId: order.id,
      status: 'PENDING_PURCHASE',
      allowedActions: ['CREATE_PURCHASE'],
    });
    expect(summaryBody.perItem[0]).toMatchObject({
      itemId: order.items[0]!.id,
      ordered: 100,
      purchased: 0,
      shipped: 0,
    });

    const missing = await api('/orders/00000000-0000-4000-8000-000000000000');
    expect(missing.status).toBe(404);
    expect((await readJson<ApiErrorBody>(missing)).error.code).toBe('NOT_FOUND');
  });
});
