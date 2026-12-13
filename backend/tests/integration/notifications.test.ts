import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { prisma } from '../../src/common/db.js';
import { seedIdentityData } from '../../src/auth/seed.js';
import { SESSION_COOKIE_NAME, createSession } from '../../src/auth/session.js';
import { resetDatabase, startTestServer, type TestServer } from './helper.js';
import { readJson, type DataBody } from './http.js';
import type { ArrivalDto, OrderDetailDto, PurchaseOrderDto } from './contracts.js';

interface NotificationDto {
  id: string;
  type: string;
  title: string;
  body: string;
  orderId: string;
  orderNo: string;
  readAt: string | null;
}

interface NotificationListBody {
  data: NotificationDto[];
  meta: { page: number; pageSize: number; total: number; unreadCount: number };
}

interface NotificationReadBody {
  data: NotificationDto;
  meta: { unreadCount: number };
}

let server: TestServer;
let adminCookie: string;
let secondAdminCookie: string;
let logisticsCookie: string;
let adminId: string;
let secondAdminId: string;
let orderId: string;
let orderNo: string;
let arrivalId: string;
let replayArrivalId: string;
let arrivalNotificationId: string;
let secondArrivalNotificationId: string;
let adminNotificationCount = 0;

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

async function loginCookie(userId: string): Promise<string> {
  return `${SESSION_COOKIE_NAME}=${(await createSession(userId)).token}`;
}

async function notificationCount(recipientId: string): Promise<number> {
  return prisma.notification.count({ where: { recipientId } });
}

beforeAll(async () => {
  server = await startTestServer();
  await resetDatabase();
  await seedIdentityData(prisma);

  const admin = await prisma.adminUser.findUniqueOrThrow({ where: { email: 'admin@factory.local' } });
  const logistics = await prisma.adminUser.findUniqueOrThrow({ where: { email: 'logistics@factory.local' } });
  const second = await prisma.adminUser.create({
    data: {
      email: 'admin2@factory.local',
      passwordHash: 'not-used-in-this-test',
      name: '第二管理员',
      role: 'ADMIN',
    },
  });
  adminId = admin.id;
  secondAdminId = second.id;
  adminCookie = await loginCookie(admin.id);
  secondAdminCookie = await loginCookie(second.id);
  logisticsCookie = await loginCookie(logistics.id);

  const customer = await prisma.customer.create({
    data: { code: 'CUS-NOTIFY', name: '通知测试客户' },
  });
  const product = await prisma.part.create({
    data: { code: 'PART-NOTIFY-FG', name: '通知测试产品', spec: 'FG' },
  });
  const raw = await prisma.part.create({
    data: { code: 'PART-NOTIFY-RM', name: '通知测试原料', spec: 'RM', unit: 'pc' },
  });
  const supplier = await prisma.supplier.create({
    data: { code: 'SUP-NOTIFY', name: '通知测试供应商' },
  });

  const orderResponse = await api('/orders', {
    method: 'POST',
    body: JSON.stringify({
      customerId: customer.id,
      dueDate: '2026-12-25',
      items: [{ partId: product.id, quantity: 100, unitPriceCents: 1250 }],
    }),
  });
  expect(orderResponse.status).toBe(201);
  const order = (await readJson<DataBody<OrderDetailDto>>(orderResponse)).data;
  orderId = order.id;
  orderNo = order.orderNo;

  const purchaseResponse = await api(`/orders/${orderId}/purchase-orders`, {
    method: 'POST',
    body: JSON.stringify({
      supplierId: supplier.id,
      items: [{ orderItemId: order.items[0]!.id, partId: raw.id, quantity: 100, unitPriceCents: 252 }],
    }),
  });
  expect(purchaseResponse.status).toBe(201);
  const purchase = (await readJson<DataBody<PurchaseOrderDto>>(purchaseResponse)).data;

  const arrivalKey = `notify-arrival-${Date.now()}`;
  const arrivalResponse = await api(
    `/purchase-items/${purchase.items[0]!.id}/arrivals`,
    {
      method: 'POST',
      headers: { 'idempotency-key': arrivalKey },
      body: JSON.stringify({ quantity: 100 }),
    },
    logisticsCookie,
  );
  expect(arrivalResponse.status).toBe(201);
  const arrival = (await readJson<DataBody<ArrivalDto>>(arrivalResponse)).data;
  arrivalId = arrival.id;

  const replayResponse = await api(
    `/purchase-items/${purchase.items[0]!.id}/arrivals`,
    {
      method: 'POST',
      headers: { 'idempotency-key': arrivalKey },
      body: JSON.stringify({ quantity: 100 }),
    },
    logisticsCookie,
  );
  expect(replayResponse.status).toBe(201);
  replayArrivalId = (await readJson<DataBody<ArrivalDto>>(replayResponse)).data.id;

  const notifications = await prisma.notification.findMany({
    where: { recipientId: adminId },
    orderBy: { createdAt: 'desc' },
  });
  adminNotificationCount = notifications.length;
  const arrivalNotification = notifications.find((row) => row.type === 'ARRIVAL_RECORDED');
  expect(arrivalNotification).toBeDefined();
  arrivalNotificationId = arrivalNotification!.id;

  const secondArrivalNotification = await prisma.notification.findFirstOrThrow({
    where: { recipientId: secondAdminId, type: 'ARRIVAL_RECORDED' },
  });
  secondArrivalNotificationId = secondArrivalNotification.id;
});

afterAll(async () => {
  await server?.close();
});

describe('T29 administrator notifications', () => {
  it('persists one notification per recipient for every key event', async () => {
    expect(adminNotificationCount).toBe(3);
    expect(await notificationCount(secondAdminId)).toBe(3);

    const response = await api(`/notifications?page=1&pageSize=50`);
    expect(response.status).toBe(200);
    const body = await readJson<NotificationListBody>(response);
    expect(body.meta.total).toBe(3);
    expect(body.meta.unreadCount).toBe(3);
    expect(body.data[0]!.type).toBe('ARRIVAL_RECORDED');
    expect(body.data[0]!.title).toBe('采购到货已登记');
    expect(body.data[0]!.orderNo).toBe(orderNo);
    expect(body.data[0]!.orderId).toBe(orderId);
    expect(body.data[0]!.readAt).toBeNull();
    expect(body.data.every((row) => row.body.includes(orderNo))).toBe(true);
  });

  it('replays the same arrival without creating another event or notification', async () => {
    expect(replayArrivalId).toBe(arrivalId);
    expect(await notificationCount(adminId)).toBe(adminNotificationCount);
    expect(await notificationCount(secondAdminId)).toBe(3);
  });

  it('marks read idempotently and keeps the unread count consistent', async () => {
    const countBefore = await api('/notifications/unread-count');
    expect((await readJson<DataBody<{ unreadCount: number }>>(countBefore)).data.unreadCount).toBe(3);

    const read = await api(`/notifications/${arrivalNotificationId}/read`, {
      method: 'POST',
      headers: { 'x-request-id': 't29-notification-read' },
    });
    expect(read.status).toBe(200);
    const readBody = await readJson<NotificationReadBody>(read);
    expect(readBody.data.id).toBe(arrivalNotificationId);
    expect(readBody.data.readAt).not.toBeNull();
    expect(readBody.meta.unreadCount).toBe(2);

    const audit = await prisma.auditLog.findFirstOrThrow({
      where: { action: 'notification.read', resourceId: arrivalNotificationId },
    });
    expect(audit).toMatchObject({
      actorId: adminId,
      requestId: 't29-notification-read',
      result: 'SUCCESS',
    });

    const secondRead = await api(`/notifications/${arrivalNotificationId}/read`, { method: 'POST' });
    expect(secondRead.status).toBe(200);
    expect((await readJson<NotificationReadBody>(secondRead)).meta.unreadCount).toBe(2);
    expect(await prisma.auditLog.count({ where: { action: 'notification.read' } })).toBe(1);

    const unread = await api('/notifications?unreadOnly=true&pageSize=50');
    const unreadBody = await readJson<NotificationListBody>(unread);
    expect(unreadBody.meta.total).toBe(2);
    expect(unreadBody.meta.unreadCount).toBe(2);
    expect(unreadBody.data.every((row) => row.readAt === null)).toBe(true);

    // Another administrator has their own unread state for the same event.
    const otherUnread = await api('/notifications/unread-count', {}, secondAdminCookie);
    expect((await readJson<DataBody<{ unreadCount: number }>>(otherUnread)).data.unreadCount).toBe(3);
  });

  it('isolates recipients and rejects on-site roles', async () => {
    const crossRead = await api(`/notifications/${secondArrivalNotificationId}/read`, { method: 'POST' }, adminCookie);
    expect(crossRead.status).toBe(404);

    const siteList = await api('/notifications', {}, logisticsCookie);
    expect(siteList.status).toBe(403);

    const unknown = await api('/notifications/00000000-0000-0000-0000-000000000000/read', { method: 'POST' });
    expect(unknown.status).toBe(404);
  });
});
