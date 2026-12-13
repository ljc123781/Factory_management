import ExcelJS from 'exceljs';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { prisma } from '../../src/common/db.js';
import { seedIdentityData } from '../../src/auth/seed.js';
import { SESSION_COOKIE_NAME, createSession } from '../../src/auth/session.js';
import { resetDatabase, startTestServer, type TestServer } from './helper.js';
import { readJson, type ApiErrorBody, type DataBody } from './http.js';

type XlsxLoadInput = Parameters<ExcelJS.Workbook['xlsx']['load']>[0];

let server: TestServer;
let adminCookie: string;
let logisticsCookie: string;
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
  const logistics = await prisma.adminUser.findUniqueOrThrow({
    where: { email: 'logistics@factory.local' },
  });
  adminCookie = `${SESSION_COOKIE_NAME}=${(await createSession(admin.id)).token}`;
  logisticsCookie = `${SESSION_COOKIE_NAME}=${(await createSession(logistics.id)).token}`;

  const customer = await prisma.customer.create({
    data: { code: 'CUS-EXPORT', name: '导出客户', contactName: '导出联系人', phone: '13800000003' },
  });
  const part = await prisma.part.create({
    data: { code: 'PART-EXPORT', name: '导出产品', spec: '规格 X' },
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

async function createOrder(quantity: number, unitPriceCents: number) {
  const response = await api('/orders', {
    method: 'POST',
    body: JSON.stringify({
      customerId,
      dueDate: '2026-12-01',
      remark: 'T28 导出测试',
      items: [{ partId, quantity, unitPriceCents }],
    }),
  });
  expect(response.status).toBe(201);
  return (await readJson<DataBody<{ id: string; orderNo: string }>>(response)).data;
}

async function exportOrders(query = '', cookie = adminCookie) {
  const response = await api(`/exports/orders${query}`, {}, cookie);
  const buffer = Buffer.from(await response.arrayBuffer());
  return { response, buffer };
}

async function readSheet(buffer: Buffer) {
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(buffer as unknown as XlsxLoadInput);
  const sheet = workbook.getWorksheet('订单列表');
  expect(sheet).toBeDefined();
  return sheet!;
}

function rowByOrderNo(sheet: ExcelJS.Worksheet, orderNo: string) {
  const row = sheet.getRows(2, sheet.rowCount - 1)?.find((candidate) => candidate.getCell(1).value === orderNo);
  expect(row).toBeDefined();
  return row!;
}

describe('GET /api/v1/exports/orders', () => {
  it('exports the filtered order snapshot as a valid xlsx', async () => {
    const first = await createOrder(100, 1250);
    const second = await createOrder(10, 999);
    await prisma.order.update({ where: { id: second.id }, data: { status: 'COMPLETED' } });

    const { response, buffer } = await exportOrders('?search=CUS-EXPORT&status=PENDING_PURCHASE');
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toContain(
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    );
    expect(response.headers.get('content-disposition')).toMatch(
      /^attachment; filename="orders-\d{8}-\d{6}\.xlsx"$/,
    );
    expect(response.headers.get('cache-control')).toContain('no-store');
    expect(response.headers.get('x-content-type-options')).toBe('nosniff');

    const sheet = await readSheet(buffer);
    expect(sheet.rowCount).toBe(2);
    expect((sheet.getRow(1).values as unknown[]).slice(1)).toEqual([
      '订单号',
      '客户编码',
      '客户名称',
      '交期',
      '状态',
      '产品编码',
      '产品名称',
      '规格',
      '数量',
      '单价（元）',
      '订单金额（元）',
      '创建时间',
    ]);

    const row = rowByOrderNo(sheet, first.orderNo);
    expect(row.getCell(2).value).toBe('CUS-EXPORT');
    expect(row.getCell(3).value).toBe('导出客户');
    expect(row.getCell(4).value).toBe('2026-12-01');
    expect(row.getCell(5).value).toBe('待采购');
    expect(row.getCell(6).value).toBe('PART-EXPORT');
    expect(row.getCell(7).value).toBe('导出产品');
    expect(row.getCell(8).value).toBe('规格 X');
    expect(row.getCell(9).value).toBe(100);
    expect(row.getCell(10).value).toBe(12.5);
    expect(row.getCell(11).value).toBe(1250);
    expect(String(row.getCell(12).value)).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/);
  });

  it('matches the list query for count and amount totals', async () => {
    await createOrder(100, 1250);
    await createOrder(10, 999);

    const listResponse = await api('/orders?search=CUS-EXPORT&pageSize=100');
    expect(listResponse.status).toBe(200);
    const list = await readJson<{
      data: Array<{ orderNo: string; totalAmountCents: number }>;
      pagination: { total: number };
    }>(listResponse);

    const { buffer } = await exportOrders('?search=CUS-EXPORT');
    const sheet = await readSheet(buffer);
    expect(sheet.rowCount).toBe(list.pagination.total + 1);

    const exportedAmounts = new Map<string, number>();
    for (let index = 2; index <= sheet.rowCount; index += 1) {
      const row = sheet.getRow(index);
      exportedAmounts.set(String(row.getCell(1).value), Math.round(Number(row.getCell(11).value) * 100));
    }
    for (const order of list.data) {
      expect(exportedAmounts.get(order.orderNo)).toBe(order.totalAmountCents);
    }
  });

  it('filters by status without leaking other rows', async () => {
    const pending = await createOrder(100, 1250);
    const completed = await createOrder(10, 999);
    await prisma.order.update({ where: { id: completed.id }, data: { status: 'COMPLETED' } });

    const { buffer } = await exportOrders('?search=CUS-EXPORT&status=COMPLETED');
    const sheet = await readSheet(buffer);
    expect(sheet.rowCount).toBe(2);
    expect(sheet.getRow(2).getCell(1).value).toBe(completed.orderNo);
    expect(sheet.getRow(2).getCell(5).value).toBe('已完成');
    expect(sheet.getRows(2, sheet.rowCount - 1)?.some((row) => row.getCell(1).value === pending.orderNo)).toBe(false);
  });

  it('keeps a header-only workbook for an empty result', async () => {
    const { response, buffer } = await exportOrders('?search=NO-SUCH-ORDER-EXPORT');
    expect(response.status).toBe(200);

    const sheet = await readSheet(buffer);
    expect(sheet.rowCount).toBe(1);
    expect(sheet.getRow(1).getCell(1).value).toBe('订单号');
    expect(sheet.getRow(1).getCell(12).value).toBe('创建时间');
  });

  it('rejects unknown export types', async () => {
    const response = await api('/exports/customers');
    expect(response.status).toBe(404);
    const body = await readJson<ApiErrorBody>(response);
    expect(body.error.code).toBe('NOT_FOUND');
  });

  it('allows only administrators and requires a session', async () => {
    const site = await api('/exports/orders', {}, logisticsCookie);
    expect(site.status).toBe(403);

    const anonymous = await fetch(`${server.baseUrl}/api/v1/exports/orders`);
    expect(anonymous.status).toBe(401);
  });
});
