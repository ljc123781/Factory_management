import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { prisma } from '../../src/common/db.js';
import { seedIdentityData } from '../../src/auth/seed.js';
import { SESSION_COOKIE_NAME, createSession } from '../../src/auth/session.js';
import { resetDatabase, startTestServer, type TestServer } from './helper.js';
import { readJson, type ApiErrorBody, type DataBody } from './http.js';

interface PartStockDto {
  partId: string;
  partCode: string;
  partName: string;
  quantity: number;
  inventoryId: string | null;
  version: number;
}

interface PartListBody {
  data: PartStockDto[];
  pagination: { total: number };
}

interface AdjustBody {
  data: {
    inventoryId: string;
    logId: string;
    before: number;
    delta: number;
    after: number;
  };
}

interface InventoryLogDto {
  before: number;
  delta: number;
  after: number;
  reason: string;
  actor: { email: string };
}

let server: TestServer;
let adminCookie: string;
let logisticsCookie: string;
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
  const logistics = await prisma.adminUser.findUniqueOrThrow({ where: { email: 'logistics@factory.local' } });
  adminCookie = `${SESSION_COOKIE_NAME}=${(await createSession(admin.id)).token}`;
  logisticsCookie = `${SESSION_COOKIE_NAME}=${(await createSession(logistics.id)).token}`;
  const part = await prisma.part.create({
    data: { code: 'PART-INV-001', name: '库存测试配件', spec: 'M10', unit: '件' },
  });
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

async function adjustPart(delta: number, key: string, reason = '盘点调整', cookie = adminCookie) {
  return api(
    '/inventory/parts/adjust',
    {
      method: 'POST',
      headers: { 'idempotency-key': key },
      body: JSON.stringify({ partId, delta, reason }),
    },
    cookie,
  );
}

async function adjustProduct(
  body: Record<string, unknown>,
  key: string,
) {
  return api('/inventory/products/adjust', {
    method: 'POST',
    headers: { 'idempotency-key': key },
    body: JSON.stringify(body),
  });
}

describe('T24 inventory', () => {
  it('lists every active part with an implicit zero balance and supports search', async () => {
    const response = await api('/inventory/parts?search=库存测试');
    expect(response.status).toBe(200);
    const body = await readJson<PartListBody>(response);
    expect(body.data).toHaveLength(1);
    expect(body.data[0]).toMatchObject({
      partId,
      partCode: 'PART-INV-001',
      partName: '库存测试配件',
      quantity: 0,
      inventoryId: null,
      version: 0,
    });
    expect(body.pagination.total).toBe(1);
  });

  it('creates stock on the first positive adjustment and writes a ledger row', async () => {
    const response = await adjustPart(10, 'inv-create-1');
    expect(response.status).toBe(200);
    const body = await readJson<AdjustBody>(response);
    expect(body.data).toMatchObject({ before: 0, delta: 10, after: 10 });

    const inventory = await prisma.partInventory.findUniqueOrThrow({ where: { partId } });
    expect(inventory.quantity).toBe(10);
    const logs = await prisma.inventoryLog.findMany({ where: { partInventoryId: inventory.id } });
    expect(logs).toHaveLength(1);
    expect(logs[0]).toMatchObject({ before: 0, delta: 10, after: 10, reason: '盘点调整', kind: 'PART' });
    expect(await prisma.auditLog.count({ where: { action: 'inventory.part.adjust' } })).toBe(1);
  });

  it('rejects a negative adjustment when no stock record exists', async () => {
    const response = await adjustPart(-1, 'inv-missing-1');
    expect(response.status).toBe(409);
    const body = await readJson<ApiErrorBody>(response);
    expect(body.error.code).toBe('STOCK_NOT_FOUND');
    expect(await prisma.partInventory.count()).toBe(0);
    expect(await prisma.inventoryLog.count()).toBe(0);
  });

  it('rejects an insufficient adjustment without changing stock', async () => {
    expect((await adjustPart(10, 'inv-seed-1')).status).toBe(200);
    const response = await adjustPart(-11, 'inv-short-1');
    expect(response.status).toBe(409);
    expect((await readJson<ApiErrorBody>(response)).error.code).toBe('STOCK_INSUFFICIENT');
    const inventory = await prisma.partInventory.findUniqueOrThrow({ where: { partId } });
    expect(inventory.quantity).toBe(10);
    expect(await prisma.inventoryLog.count()).toBe(1);
  });

  it('replays the same key and rejects the same key with a different body', async () => {
    const first = await adjustPart(10, 'inv-idem-1');
    const firstBody = await readJson<AdjustBody>(first);
    const replay = await adjustPart(10, 'inv-idem-1');
    expect(replay.status).toBe(200);
    const replayBody = await readJson<AdjustBody>(replay);
    expect(replayBody.data.logId).toBe(firstBody.data.logId);
    expect(replayBody.data.after).toBe(10);
    expect(await prisma.inventoryLog.count()).toBe(1);

    const conflict = await adjustPart(5, 'inv-idem-1');
    expect(conflict.status).toBe(409);
    expect((await readJson<ApiErrorBody>(conflict)).error.code).toBe('IDEMPOTENCY_KEY_REUSED');
    expect((await prisma.partInventory.findUniqueOrThrow({ where: { partId } })).quantity).toBe(10);
  });

  it('does not replay a key claimed by another administrator', async () => {
    const admin = await prisma.adminUser.findUniqueOrThrow({ where: { email: 'admin@factory.local' } });
    const otherAdmin = await prisma.adminUser.create({
      data: {
        email: 'second-admin@factory.local',
        name: '第二管理员',
        role: 'ADMIN',
        passwordHash: admin.passwordHash,
      },
    });
    const otherCookie = `${SESSION_COOKIE_NAME}=${(await createSession(otherAdmin.id)).token}`;

    const first = await adjustPart(10, 'inv-actor-key');
    expect(first.status).toBe(200);
    expect((await readJson<AdjustBody>(first)).data.after).toBe(10);

    const replay = await adjustPart(10, 'inv-actor-key', '盘点调整', otherCookie);
    expect(replay.status).toBe(409);
    expect((await readJson<ApiErrorBody>(replay)).error.code).toBe('IDEMPOTENCY_KEY_REUSED');
    expect((await prisma.partInventory.findUniqueOrThrow({ where: { partId } })).quantity).toBe(10);
    expect(await prisma.inventoryLog.count()).toBe(1);
  });

  it('allows only one of two concurrent decrements to pass the non-negative gate', async () => {
    expect((await adjustPart(10, 'inv-conc-seed')).status).toBe(200);
    const [left, right] = await Promise.all([adjustPart(-7, 'inv-conc-a'), adjustPart(-7, 'inv-conc-b')]);
    const statuses = [left.status, right.status].sort((a, b) => a - b);
    expect(statuses).toEqual([200, 409]);
    const inventory = await prisma.partInventory.findUniqueOrThrow({ where: { partId } });
    expect(inventory.quantity).toBe(3);
    expect(await prisma.inventoryLog.count()).toBe(2);
  });

  it('creates one product identity when two first adjustments race', async () => {
    const body = { productName: '并发成品', productSpec: '规格A', delta: 1, reason: '首次入库' };
    const [left, right] = await Promise.all([
      adjustProduct(body, 'prod-conc-a'),
      adjustProduct(body, 'prod-conc-b'),
    ]);
    expect([left.status, right.status]).toEqual([200, 200]);
    const rows = await prisma.productInventory.findMany({ where: { productName: '并发成品' } });
    expect(rows).toHaveLength(1);
    const row = rows[0]!;
    expect(row.quantity).toBe(2);
    expect(await prisma.inventoryLog.count({ where: { productInventoryId: row.id } })).toBe(2);
  });

  it('returns ledger entries and forbids non-admin inventory access', async () => {
    const created = await readJson<AdjustBody>(await adjustPart(10, 'inv-log-1'));
    const logs = await api(`/inventory/parts/${created.data.inventoryId}/logs`);
    expect(logs.status).toBe(200);
    const body = await readJson<{ data: InventoryLogDto[] }>(logs);
    expect(body.data).toHaveLength(1);
    expect(body.data[0]!).toMatchObject({ before: 0, delta: 10, after: 10, reason: '盘点调整' });
    expect(body.data[0]!.actor.email).toBe('admin@factory.local');

    expect((await api('/inventory/parts', {}, logisticsCookie)).status).toBe(403);
    expect((await adjustPart(1, 'inv-forbidden', 'x', logisticsCookie)).status).toBe(403);
  });
});
