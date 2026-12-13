import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { prisma } from '../../src/common/db.js';
import { seedIdentityData } from '../../src/auth/seed.js';
import { SESSION_COOKIE_NAME, createSession } from '../../src/auth/session.js';
import { resetDatabase, startTestServer, type TestServer } from './helper.js';
import { readJson } from './http.js';

interface ProfitBody {
  data: {
    orderNo: string;
    salesCents: number;
    purchaseCents: number;
    productionCents: number;
    grossProfitCents: number;
    grossMarginBasisPoints: number;
    grossMarginPercent: number;
    disclaimer: string;
    basis: {
      orderItems: Array<{ quantity: number; unitPriceCents: number; amountCents: number }>;
      purchaseItems: Array<{ quantity: number; amountCents: number }>;
      productionFeedbacks: Array<{ quantity: number; amountCents: number }>;
    };
  };
}

let server: TestServer;
let adminCookie: string;
let logisticsCookie: string;
let orderId: string;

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
  const logistics = await prisma.adminUser.findUniqueOrThrow({ where: { email: 'logistics@factory.local' } });
  adminCookie = `${SESSION_COOKIE_NAME}=${(await createSession(admin.id)).token}`;
  logisticsCookie = `${SESSION_COOKIE_NAME}=${(await createSession(logistics.id)).token}`;

  const department = await prisma.department.findFirstOrThrow({ where: { category: 'PRODUCTION' } });
  const customer = await prisma.customer.create({
    data: { code: 'A22-CUS-001', name: 'A22 利润客户', contactName: '验收人' },
  });
  const supplier = await prisma.supplier.create({
    data: { code: 'A22-SUP-001', name: 'A22 利润供应商' },
  });
  const part = await prisma.part.create({
    data: { code: 'A22-PART-001', name: 'A22 原料', spec: '原料规格', unit: '件' },
  });

  const order = await prisma.order.create({
    data: {
      orderNo: 'ORD-A22-0001',
      customerId: customer.id,
      customerCode: customer.code,
      customerName: customer.name,
      dueDate: new Date('2026-12-31T00:00:00+08:00'),
      status: 'COMPLETED',
      createdById: admin.id,
      items: {
        create: {
          partId: part.id,
          productCode: 'A22-FG-001',
          productName: 'A22 成品',
          productSpec: '成品规格',
          quantity: 100,
          unitPriceCents: 1_250,
        },
      },
    },
    include: { items: true },
  });
  orderId = order.id;
  const item = order.items[0]!;

  await prisma.purchaseOrder.create({
    data: {
      purchaseNo: 'PO-A22-0001',
      orderId: order.id,
      supplierId: supplier.id,
      supplierCode: supplier.code,
      supplierName: supplier.name,
      createdById: admin.id,
      items: {
        create: {
          orderItemId: item.id,
          partId: part.id,
          partCode: part.code,
          partName: part.name,
          partSpec: part.spec,
          partUnit: part.unit,
          quantity: 120,
          unitPriceCents: 210,
        },
      },
    },
  });

  await prisma.productionOrder.create({
    data: {
      orderId: order.id,
      orderItemId: item.id,
      departmentId: department.id,
      departmentName: department.name,
      productCode: item.productCode,
      productName: item.productName,
      productSpec: item.productSpec,
      sourcePartId: part.id,
      sourcePartCode: part.code,
      sourcePartName: part.name,
      sourcePartSpec: part.spec,
      processName: 'A22 工序',
      quantity: 100,
      processUnitPriceCents: 120,
      dueDate: new Date('2026-12-31T00:00:00+08:00'),
      createdById: admin.id,
      feedbacks: { create: { quantity: 100, reportedById: admin.id } },
    },
  });
});

function api(path: string, cookie = adminCookie) {
  return fetch(`${server.baseUrl}/api/v1${path}`, { headers: { cookie } });
}

describe('T26 order profit', () => {
  it('matches A22: 1250 sales, 252 purchase, 120 production, 878 profit and 70.24%', async () => {
    const response = await api(`/orders/${orderId}/profit`);
    expect(response.status).toBe(200);
    const body = await readJson<ProfitBody>(response);
    expect(body.data).toMatchObject({
      orderNo: 'ORD-A22-0001',
      salesCents: 125_000,
      purchaseCents: 25_200,
      productionCents: 12_000,
      grossProfitCents: 87_800,
      grossMarginBasisPoints: 7_024,
      grossMarginPercent: 70.24,
    });
    expect(body.data.disclaimer).toContain('不等同于最终财务利润');
    expect(body.data.basis.orderItems[0]).toMatchObject({ quantity: 100, unitPriceCents: 1_250, amountCents: 125_000 });
    expect(body.data.basis.purchaseItems[0]).toMatchObject({ quantity: 120, amountCents: 25_200 });
    expect(body.data.basis.productionFeedbacks[0]).toMatchObject({ quantity: 100, amountCents: 12_000 });
  });

  it('returns zeros for an order with no purchase or production, without NaN', async () => {
    const customer = await prisma.customer.create({
      data: { code: 'A22-CUS-EMPTY', name: 'A22 空成本客户' },
    });
    const part = await prisma.part.create({
      data: { code: 'A22-PART-EMPTY', name: 'A22 空成本原料', spec: '规格' },
    });
    const admin = await prisma.adminUser.findUniqueOrThrow({ where: { email: 'admin@factory.local' } });
    const order = await prisma.order.create({
      data: {
        orderNo: 'ORD-A22-EMPTY',
        customerId: customer.id,
        customerCode: customer.code,
        customerName: customer.name,
        dueDate: new Date('2026-12-31T00:00:00+08:00'),
        createdById: admin.id,
        items: {
          create: {
            partId: part.id,
            productCode: 'A22-FG-EMPTY',
            productName: '空成本成品',
            productSpec: '规格',
            quantity: 1,
            unitPriceCents: 0,
          },
        },
      },
    });

    const body = await readJson<ProfitBody>(await api(`/orders/${order.id}/profit`));
    expect(body.data).toMatchObject({ salesCents: 0, grossProfitCents: 0, grossMarginPercent: 0 });
  });

  it('requires an administrator and returns 404 for an unknown order', async () => {
    expect((await api(`/orders/${orderId}/profit`, logisticsCookie)).status).toBe(403);
    expect((await api('/orders/00000000-0000-4000-8000-000000000000/profit')).status).toBe(404);
  });
});
