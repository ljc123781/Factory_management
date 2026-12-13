import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { prisma } from '../../src/common/db.js';
import { seedIdentityData } from '../../src/auth/seed.js';
import { SESSION_COOKIE_NAME, createSession } from '../../src/auth/session.js';
import { resetDatabase, startTestServer, type TestServer } from './helper.js';
import { readJson, type ApiErrorBody, type DataBody } from './http.js';
import type {
  ArrivalByKeyDto,
  ArrivalDto,
  ArrivalHistoryDto,
  OperationSummaryDto,
  OrderDto,
  PendingArrivalDto,
  PurchaseOrderDto,
} from './contracts.js';

let server: TestServer;
let adminCookie: string;
let logisticsCookie: string;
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
  const logistics = await prisma.adminUser.findUniqueOrThrow({
    where: { email: 'logistics@factory.local' },
  });
  const qc = await prisma.adminUser.findUniqueOrThrow({ where: { email: 'qc@factory.local' } });
  adminCookie = `${SESSION_COOKIE_NAME}=${(await createSession(admin.id)).token}`;
  logisticsCookie = `${SESSION_COOKIE_NAME}=${(await createSession(logistics.id)).token}`;
  qcCookie = `${SESSION_COOKIE_NAME}=${(await createSession(qc.id)).token}`;

  const customer = await prisma.customer.create({
    data: { code: 'CUS-ARR', name: '到货客户', contactName: '李经理', phone: '13800000004' },
  });
  const productPart = await prisma.part.create({
    data: { code: 'PART-ARR-FG', name: '到货成品', spec: '成品规格' },
  });
  const purchasePart = await prisma.part.create({
    data: { code: 'PART-ARR-RM', name: '到货原料', spec: '原料规格', unit: '件' },
  });
  const supplier = await prisma.supplier.create({
    data: { code: 'SUP-ARR', name: '到货供应商', contactName: '赵经理', phone: '13900000001' },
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

async function createPurchase() {
  const order = await createOrder();
  const response = await api(`/orders/${order.id}/purchase-orders`, {
    method: 'POST',
    body: JSON.stringify({
      supplierId,
      items: [
        {
          orderItemId: order.items[0]!.id,
          partId: purchasePartId,
          quantity: 100,
          unitPriceCents: 252,
        },
      ],
    }),
  });
  expect(response.status).toBe(201);
  const purchase = (await readJson<DataBody<PurchaseOrderDto>>(response)).data;
  return { order, purchase, purchaseItemId: purchase.items[0]!.id };
}

function arrival(
  purchaseItemId: string,
  key: string,
  body: Record<string, unknown> = { quantity: 100 },
  cookie = logisticsCookie,
) {
  return api(
    `/purchase-items/${purchaseItemId}/arrivals`,
    {
      method: 'POST',
      headers: { 'idempotency-key': key },
      body: JSON.stringify(body),
    },
    cookie,
  );
}

describe('arrival authorization and idempotency key', () => {
  it('allows only logistics and requires an idempotency key', async () => {
    const { purchaseItemId } = await createPurchase();

    const anonymous = await fetch(
      `${server.baseUrl}/api/v1/purchase-items/${purchaseItemId}/arrivals`,
      { method: 'POST' },
    );
    expect(anonymous.status).toBe(401);

    const admin = await arrival(purchaseItemId, 'k-admin', { quantity: 1 }, adminCookie);
    expect(admin.status).toBe(403);

    const qc = await arrival(purchaseItemId, 'k-qc', { quantity: 1 }, qcCookie);
    expect(qc.status).toBe(403);

    const noKey = await api(
      `/purchase-items/${purchaseItemId}/arrivals`,
      {
        method: 'POST',
        body: JSON.stringify({ quantity: 1 }),
      },
      logisticsCookie,
    );
    expect(noKey.status).toBe(400);
    const noKeyBody = await readJson<ApiErrorBody>(noKey);
    expect(noKeyBody.error.code).toBe('IDEMPOTENCY_KEY_REQUIRED');
  });
});

describe('POST /purchase-items/:id/arrivals', () => {
  it('registers one full arrival, updates the purchase and writes audit', async () => {
    const { order, purchase, purchaseItemId } = await createPurchase();
    const response = await arrival(purchaseItemId, 'arrival-full');
    expect(response.status).toBe(201);
    const body = await readJson<DataBody<ArrivalDto>>(response);
    expect(body.data).toMatchObject({
      purchaseItemId,
      purchaseOrderId: purchase.id,
      purchaseNo: purchase.purchaseNo,
      orderId: order.id,
      orderNo: order.orderNo,
      quantity: 100,
      purchaseQuantity: 100,
      cumulativeArrived: 100,
      remainingQuantity: 0,
      purchaseStatus: 'ARRIVED',
    });
    expect(body.data.arrivedAt).toBeTruthy();

    expect(await prisma.arrival.count()).toBe(1);
    expect(await prisma.auditLog.count({ where: { action: 'arrival.create' } })).toBe(1);

    const detail = await api(`/purchase-orders/${purchase.id}`);
    const purchaseDetail = await readJson<DataBody<PurchaseOrderDto>>(detail);
    expect(purchaseDetail.data.status).toBe('ARRIVED');
    expect(purchaseDetail.data.items[0]!).toMatchObject({
      arrivedQuantity: 100,
      remainingQuantity: 0,
    });

    const summary = await api(`/orders/${order.id}/operation-summary`);
    const summaryBody = await readJson<DataBody<OperationSummaryDto>>(summary);
    expect(summaryBody.data.perItem[0]!.arrived).toBe(100);
    expect(summaryBody.data.allowedActions).toEqual(['DISPATCH_PRODUCTION']);
  });

  it('replays the same key and body without a second row or notification', async () => {
    const { purchaseItemId } = await createPurchase();
    const first = await arrival(purchaseItemId, 'arrival-replay');
    expect(first.status).toBe(201);
    const firstBody = await readJson<DataBody<ArrivalDto>>(first);

    const second = await arrival(purchaseItemId, 'arrival-replay');
    expect(second.status).toBe(201);
    expect(second.headers.get('idempotency-replayed')).toBe('true');
    const secondBody = await readJson<DataBody<ArrivalDto>>(second);

    expect(secondBody.data.id).toBe(firstBody.data.id);
    expect(secondBody.data.cumulativeArrived).toBe(100);
    expect(await prisma.arrival.count()).toBe(1);
    expect(await prisma.auditLog.count({ where: { action: 'arrival.create' } })).toBe(1);
  });

  it('rejects the same key with a different body', async () => {
    const { purchaseItemId } = await createPurchase();
    const first = await arrival(purchaseItemId, 'arrival-different');
    expect(first.status).toBe(201);

    const second = await arrival(purchaseItemId, 'arrival-different', { quantity: 99 });
    expect(second.status).toBe(409);
    const body = await readJson<ApiErrorBody>(second);
    expect(body.error.code).toBe('IDEMPOTENCY_KEY_REUSED');
    expect(await prisma.arrival.count()).toBe(1);
  });

  it('lets exactly one of concurrent identical requests create the row', async () => {
    const { purchaseItemId } = await createPurchase();
    const responses = await Promise.all(
      Array.from({ length: 5 }, () => arrival(purchaseItemId, 'arrival-concurrent')),
    );
    const bodies = await Promise.all(
      responses.map((response) => readJson<DataBody<ArrivalDto>>(response)),
    );
    expect(responses.every((response) => response.status === 201)).toBe(true);
    const ids = new Set(bodies.map((body) => body.data.id));
    expect(ids.size).toBe(1);
    expect(await prisma.arrival.count()).toBe(1);
    expect((await prisma.arrival.findFirstOrThrow()).quantity).toBe(100);
  });

  it('serializes different keys competing for the remaining quantity', async () => {
    const { purchaseItemId } = await createPurchase();
    const responses = await Promise.all([
      arrival(purchaseItemId, 'arrival-race-a', { quantity: 60 }),
      arrival(purchaseItemId, 'arrival-race-b', { quantity: 60 }),
    ]);
    const statuses = responses.map((response) => response.status).sort();
    expect(statuses).toEqual([201, 409]);
    const total = (await prisma.arrival.aggregate({ _sum: { quantity: true } }))._sum.quantity;
    expect(total).toBe(60);
    expect(await prisma.arrival.count()).toBe(1);
  });

  it('rejects cumulative quantity above the purchased quantity', async () => {
    const { purchaseItemId } = await createPurchase();
    const response = await arrival(purchaseItemId, 'arrival-over', { quantity: 101 });
    expect(response.status).toBe(409);
    const body = await readJson<ApiErrorBody>(response);
    expect(body.error.code).toBe('ARRIVAL_EXCEEDS_PURCHASE');
    expect(body.error.details).toMatchObject({
      purchaseQuantity: 100,
      alreadyArrived: 0,
      requested: 101,
      remaining: 100,
    });
    expect(await prisma.arrival.count()).toBe(0);
  });

  it('supports partial arrival as PARTIALLY_ARRIVED then completes', async () => {
    const { purchaseItemId } = await createPurchase();
    const first = await arrival(purchaseItemId, 'arrival-part-1', { quantity: 40 });
    expect(first.status).toBe(201);
    const firstBody = await readJson<DataBody<ArrivalDto>>(first);
    expect(firstBody.data).toMatchObject({
      cumulativeArrived: 40,
      remainingQuantity: 60,
      purchaseStatus: 'PARTIALLY_ARRIVED',
    });

    const second = await arrival(purchaseItemId, 'arrival-part-2', { quantity: 60 });
    expect(second.status).toBe(201);
    const secondBody = await readJson<DataBody<ArrivalDto>>(second);
    expect(secondBody.data).toMatchObject({
      cumulativeArrived: 100,
      remainingQuantity: 0,
      purchaseStatus: 'ARRIVED',
    });
    expect(await prisma.arrival.count()).toBe(2);
  });

  it('rejects another key after the line is fully received', async () => {
    const { purchaseItemId } = await createPurchase();
    expect((await arrival(purchaseItemId, 'arrival-fill')).status).toBe(201);
    const extra = await arrival(purchaseItemId, 'arrival-extra', { quantity: 1 });
    expect(extra.status).toBe(409);
    expect((await readJson<ApiErrorBody>(extra)).error.code).toBe('ARRIVAL_EXCEEDS_PURCHASE');
    expect(await prisma.arrival.count()).toBe(1);
  });

  it('validates quantity and arrival time', async () => {
    const { purchaseItemId } = await createPurchase();
    for (const quantity of [0, -1, 1.5, '10']) {
      const response = await arrival(purchaseItemId, `arrival-invalid-${String(quantity)}`, {
        quantity,
      });
      expect(response.status).toBe(400);
    }
    const invalidTime = await arrival(purchaseItemId, 'arrival-invalid-time', {
      quantity: 1,
      arrivedAt: 'not-a-date',
    });
    expect(invalidTime.status).toBe(400);
    expect(await prisma.arrival.count()).toBe(0);
  });

  it('returns 404 for an unknown purchase item', async () => {
    const response = await arrival('00000000-0000-4000-8000-000000000000', 'arrival-missing');
    expect(response.status).toBe(404);
  });
});

describe('GET arrival history', () => {
  it('returns cumulative totals and rows for admin and logistics but not qc', async () => {
    const { purchaseItemId } = await createPurchase();
    expect((await arrival(purchaseItemId, 'arrival-history-1', { quantity: 40 })).status).toBe(201);
    expect((await arrival(purchaseItemId, 'arrival-history-2', { quantity: 60 })).status).toBe(201);

    const admin = await api(`/purchase-items/${purchaseItemId}/arrivals`);
    expect(admin.status).toBe(200);
    const body = await readJson<DataBody<ArrivalHistoryDto>>(admin);
    expect(body.data).toMatchObject({
      purchaseItemId,
      purchaseQuantity: 100,
      arrivedQuantity: 100,
      remainingQuantity: 0,
    });
    expect(body.data.arrivals).toHaveLength(2);
    expect(body.data.arrivals[0]!.quantity).toBe(40);

    const logistics = await api(`/purchase-items/${purchaseItemId}/arrivals`, {}, logisticsCookie);
    expect(logistics.status).toBe(200);

    const qc = await api(`/purchase-items/${purchaseItemId}/arrivals`, {}, qcCookie);
    expect(qc.status).toBe(403);
  });
});

describe('arrival queue and idempotency lookup', () => {
  it('lists pending purchase lines with remaining quantity for logistics and admin only', async () => {
    const { purchaseItemId, purchase } = await createPurchase();

    const anonymous = await fetch(`${server.baseUrl}/api/v1/arrivals/pending`);
    expect(anonymous.status).toBe(401);
    expect((await api('/arrivals/pending', {}, qcCookie)).status).toBe(403);

    const first = await api('/arrivals/pending', {}, logisticsCookie);
    expect(first.status).toBe(200);
    const firstBody = await readJson<DataBody<PendingArrivalDto[]>>(first);
    expect(firstBody.data).toHaveLength(1);
    expect(firstBody.data[0]!).toMatchObject({
      purchaseItemId,
      purchaseNo: purchase.purchaseNo,
      purchaseQuantity: 100,
      arrivedQuantity: 0,
      remainingQuantity: 100,
    });

    expect((await arrival(purchaseItemId, 'arrival-queue-partial', { quantity: 40 })).status).toBe(201);
    const partial = await readJson<DataBody<PendingArrivalDto[]>>(
      await api('/arrivals/pending', {}, logisticsCookie),
    );
    expect(partial.data[0]!).toMatchObject({ arrivedQuantity: 40, remainingQuantity: 60 });

    expect((await arrival(purchaseItemId, 'arrival-queue-rest', { quantity: 60 })).status).toBe(201);
    const done = await readJson<DataBody<PendingArrivalDto[]>>(
      await api('/arrivals/pending', {}, logisticsCookie),
    );
    expect(done.data).toHaveLength(0);

    expect((await api('/arrivals/pending')).status).toBe(200);
  });

  it('returns the stored arrival for a completed key and 404 for an unknown key', async () => {
    const { purchaseItemId } = await createPurchase();
    const key = 'arrival-lookup-completed';
    const created = await arrival(purchaseItemId, key, { quantity: 25, remark: '查询测试' });
    expect(created.status).toBe(201);
    const createdBody = await readJson<DataBody<ArrivalDto>>(created);

    const found = await api(`/arrivals/by-key/${key}`, {}, logisticsCookie);
    expect(found.status).toBe(200);
    const foundBody = await readJson<DataBody<ArrivalByKeyDto>>(found);
    expect(foundBody.data).toMatchObject({
      key,
      status: 'COMPLETED',
      responseStatus: 201,
      resourceId: purchaseItemId,
    });
    expect(foundBody.data.arrival.id).toBe(createdBody.data.id);
    expect(foundBody.data.arrival.quantity).toBe(25);

    expect((await api(`/arrivals/by-key/${key}`, {}, qcCookie)).status).toBe(403);
    expect((await api('/arrivals/by-key/does-not-exist', {}, logisticsCookie)).status).toBe(404);
  });

  it('returns 202 while the key is still in progress', async () => {
    await prisma.idempotencyRecord.create({
      data: {
        scope: 'purchase-arrival',
        key: 'arrival-lookup-in-progress',
        requestHash: 'pending',
        status: 'IN_PROGRESS',
        expiresAt: new Date(Date.now() + 60_000),
      },
    });

    const response = await api('/arrivals/by-key/arrival-lookup-in-progress', {}, logisticsCookie);
    expect(response.status).toBe(202);
    const body = await readJson<DataBody<ArrivalByKeyDto>>(response);
    expect(body.data.status).toBe('IN_PROGRESS');
  });
});
