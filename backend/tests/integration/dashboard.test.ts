import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { OrderStatus } from '@prisma/client';
import { prisma } from '../../src/common/db.js';
import { seedIdentityData } from '../../src/auth/seed.js';
import { SESSION_COOKIE_NAME, createSession } from '../../src/auth/session.js';
import { ORDER_STATUS_LABELS } from '../../src/orders/state.js';
import { resetDatabase, startTestServer, type TestServer } from './helper.js';
import { readJson } from './http.js';

interface OrderStatsBody {
  data: {
    totalOrders: number;
    scope: string;
    byStatus: Array<{ status: string; count: number }>;
  };
}

interface ProductionProgressBody {
  data: {
    totalTasks: number;
    statusCounts: Record<string, number>;
    dispatchedQuantity: number;
    reportedQuantity: number;
    progressBasisPoints: number;
    progressPercent: number;
    note: string;
  };
}

interface ProfitStatsBody {
  data: {
    orderCount: number;
    salesCents: number;
    purchaseCents: number;
    productionCents: number;
    grossProfitCents: number;
    grossMarginBasisPoints: number;
    grossMarginPercent: number;
    disclaimer: string;
    byOrder: Array<{
      orderId: string;
      salesCents: number;
      purchaseCents: number;
      productionCents: number;
      grossProfitCents: number;
      grossMarginBasisPoints: number;
    }>;
  };
}

interface OrderPageBody {
  data: unknown[];
  pagination: { total: number };
}

const STATUSES = Object.keys(ORDER_STATUS_LABELS) as OrderStatus[];

let server: TestServer;
let adminCookie: string;
let logisticsCookie: string;
let adminId: string;
let customerId: string;
let partId: string;
let departmentId: string;
let sequence = 0;

function api(path: string, cookie = adminCookie) {
  return fetch(`${server.baseUrl}/api/v1${path}`, { headers: { cookie } });
}

async function createOrder(status: OrderStatus, quantity = 100, unitPriceCents = 1_250) {
  sequence += 1;
  const order = await prisma.order.create({
    data: {
      orderNo: `ORD-T30-${String(sequence).padStart(4, '0')}`,
      customerId,
      customerCode: 'T30-CUS',
      customerName: 'T30 看板客户',
      dueDate: new Date('2026-12-31T00:00:00+08:00'),
      status,
      createdById: adminId,
      items: {
        create: {
          partId,
          productCode: `T30-FG-${sequence}`,
          productName: `T30 成品 ${sequence}`,
          productSpec: '成品规格',
          quantity,
          unitPriceCents,
        },
      },
    },
    include: { items: true },
  });
  return { order, item: order.items[0]! };
}

async function createTask(
  orderId: string,
  orderItemId: string,
  status: 'PENDING' | 'IN_PROGRESS' | 'COMPLETED',
  quantity: number,
  reportedQuantity: number,
) {
  return prisma.productionOrder.create({
    data: {
      orderId,
      orderItemId,
      departmentId,
      departmentName: '生产一部',
      productCode: 'T30-TASK-FG',
      productName: 'T30 生产成品',
      productSpec: '成品规格',
      sourcePartId: partId,
      sourcePartCode: 'T30-RM',
      sourcePartName: 'T30 原料',
      sourcePartSpec: '原料规格',
      processName: 'T30 工序',
      quantity,
      processUnitPriceCents: 120,
      status,
      dueDate: new Date('2026-12-31T00:00:00+08:00'),
      createdById: adminId,
      feedbacks:
        reportedQuantity > 0
          ? { create: { quantity: reportedQuantity, reportedById: adminId } }
          : undefined,
    },
  });
}

beforeAll(async () => {
  server = await startTestServer();
});

afterAll(async () => {
  await server.close();
});

beforeEach(async () => {
  sequence = 0;
  await resetDatabase();
  await seedIdentityData(prisma);
  const admin = await prisma.adminUser.findUniqueOrThrow({ where: { email: 'admin@factory.local' } });
  const logistics = await prisma.adminUser.findUniqueOrThrow({ where: { email: 'logistics@factory.local' } });
  adminId = admin.id;
  adminCookie = `${SESSION_COOKIE_NAME}=${(await createSession(admin.id)).token}`;
  logisticsCookie = `${SESSION_COOKIE_NAME}=${(await createSession(logistics.id)).token}`;

  const customer = await prisma.customer.create({
    data: { code: 'T30-CUS', name: 'T30 看板客户' },
  });
  const part = await prisma.part.create({
    data: { code: 'T30-RM', name: 'T30 原料', spec: '原料规格', unit: '件' },
  });
  const department = await prisma.department.findFirstOrThrow({
    where: { category: 'PRODUCTION' },
  });
  customerId = customer.id;
  partId = part.id;
  departmentId = department.id;
});

describe('T30 dashboard', () => {
  it('returns zeroed, explicit data for an empty database', async () => {
    const stats = await readJson<OrderStatsBody>(await api('/dashboard/order-stats'));
    expect(stats.data.totalOrders).toBe(0);
    expect(stats.data.scope).toBe('ALL_ORDERS');
    expect(stats.data.byStatus).toHaveLength(8);
    expect(stats.data.byStatus.every((row) => row.count === 0)).toBe(true);

    const progress = await readJson<ProductionProgressBody>(await api('/dashboard/production-progress'));
    expect(progress.data).toMatchObject({
      totalTasks: 0,
      statusCounts: { PENDING: 0, IN_PROGRESS: 0, COMPLETED: 0 },
      dispatchedQuantity: 0,
      reportedQuantity: 0,
      progressBasisPoints: 0,
      progressPercent: 0,
    });
    expect(progress.data.note).toContain('不计算每小时产能');

    const profit = await readJson<ProfitStatsBody>(await api('/dashboard/profit-stats'));
    expect(profit.data).toMatchObject({
      orderCount: 0,
      salesCents: 0,
      purchaseCents: 0,
      productionCents: 0,
      grossProfitCents: 0,
      grossMarginBasisPoints: 0,
      grossMarginPercent: 0,
    });
    expect(profit.data.byOrder).toEqual([]);
  });

  it('returns eight status counts whose sum and per-status values match the order list', async () => {
    for (const status of STATUSES) await createOrder(status);

    const stats = await readJson<OrderStatsBody>(await api('/dashboard/order-stats'));
    expect(stats.data.totalOrders).toBe(8);
    expect(stats.data.byStatus.map((row) => row.status)).toEqual(STATUSES);
    for (const row of stats.data.byStatus) {
      expect(row.count).toBe(1);
      const list = await readJson<OrderPageBody>(await api(`/orders?status=${row.status}&pageSize=100`));
      expect(list.pagination.total).toBe(row.count);
    }

    const all = await readJson<OrderPageBody>(await api('/orders?pageSize=100'));
    expect(all.pagination.total).toBe(stats.data.totalOrders);
  });

  it('computes production progress from task quantities and actual feedback', async () => {
    const first = await createOrder('IN_PRODUCTION');
    const second = await createOrder('PENDING_QC');
    const third = await createOrder('PENDING_PURCHASE');
    await createTask(first.order.id, first.item.id, 'IN_PROGRESS', 100, 60);
    await createTask(second.order.id, second.item.id, 'COMPLETED', 40, 40);
    await createTask(third.order.id, third.item.id, 'PENDING', 10, 0);

    const body = await readJson<ProductionProgressBody>(await api('/dashboard/production-progress'));
    expect(body.data).toMatchObject({
      totalTasks: 3,
      statusCounts: { PENDING: 1, IN_PROGRESS: 1, COMPLETED: 1 },
      dispatchedQuantity: 150,
      reportedQuantity: 100,
      progressBasisPoints: 6_667,
      progressPercent: 66.67,
    });
    expect(body.data.note).toContain('不计算每小时产能');
  });

  it('reconciles aggregate profit with each order profit and computes margin from totals', async () => {
    const supplier = await prisma.supplier.create({
      data: { code: 'T30-SUP', name: 'T30 供应商' },
    });

    const full = await createOrder('COMPLETED', 100, 1_250);
    const task = await createTask(full.order.id, full.item.id, 'COMPLETED', 100, 100);
    expect(task.quantity).toBe(100);
    await prisma.purchaseOrder.create({
      data: {
        purchaseNo: 'PO-T30-0001',
        orderId: full.order.id,
        supplierId: supplier.id,
        supplierCode: supplier.code,
        supplierName: supplier.name,
        createdById: adminId,
        items: {
          create: {
            orderItemId: full.item.id,
            partId,
            partCode: 'T30-RM',
            partName: 'T30 原料',
            partSpec: '原料规格',
            partUnit: '件',
            quantity: 120,
            unitPriceCents: 210,
          },
        },
      },
    });
    await createOrder('PENDING_PURCHASE', 4, 10_000);

    const body = await readJson<ProfitStatsBody>(await api('/dashboard/profit-stats'));
    expect(body.data).toMatchObject({
      orderCount: 2,
      salesCents: 165_000,
      purchaseCents: 25_200,
      productionCents: 12_000,
      grossProfitCents: 127_800,
      grossMarginBasisPoints: 7_745,
      grossMarginPercent: 77.45,
    });
    expect(body.data.disclaimer).toContain('不等同于最终财务利润');
    expect(body.data.byOrder).toHaveLength(2);

    const fullRow = body.data.byOrder.find((row) => row.orderId === full.order.id);
    expect(fullRow).toMatchObject({
      salesCents: 125_000,
      purchaseCents: 25_200,
      productionCents: 12_000,
      grossProfitCents: 87_800,
      grossMarginBasisPoints: 7_024,
    });
    const detail = await readJson<{
      data: { grossProfitCents: number; salesCents: number };
    }>(await api(`/orders/${full.order.id}/profit`));
    expect(fullRow!.grossProfitCents).toBe(detail.data.grossProfitCents);
    expect(fullRow!.salesCents).toBe(detail.data.salesCents);
  });

  it('rejects anonymous and non-admin access to every dashboard endpoint', async () => {
    for (const path of ['/dashboard/order-stats', '/dashboard/production-progress', '/dashboard/profit-stats']) {
      expect((await fetch(`${server.baseUrl}/api/v1${path}`)).status).toBe(401);
      expect((await api(path, logisticsCookie)).status).toBe(403);
      expect((await api(path)).status).toBe(200);
    }
  });
});
