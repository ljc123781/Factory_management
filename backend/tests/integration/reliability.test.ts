import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { prisma } from '../../src/common/db.js';
import { seedIdentityData } from '../../src/auth/seed.js';
import { SESSION_COOKIE_NAME, createSession } from '../../src/auth/session.js';
import { resetDatabase, startTestServer, type TestServer } from './helper.js';

let server: TestServer;
let adminCookie: string;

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
  adminCookie = `${SESSION_COOKIE_NAME}=${(await createSession(admin.id)).token}`;
});

function api(path: string, init: RequestInit = {}) {
  return fetch(`${server.baseUrl}/api/v1${path}`, {
    ...init,
    headers: {
      cookie: adminCookie,
      ...(init.body ? { 'content-type': 'application/json' } : {}),
      ...(init.headers ?? {}),
    },
  });
}

async function retryFetch(run: () => Promise<Response>, attempts = 6): Promise<Response> {
  let lastError: unknown;
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    try {
      return await run();
    } catch (error) {
      lastError = error;
      await new Promise((resolve) => setTimeout(resolve, 300));
    }
  }
  throw lastError;
}

async function createPart(code: string, initial: number) {
  const part = await prisma.part.create({
    data: { code, name: `可靠性配件 ${code}`, spec: 'M10', unit: '件' },
  });
  const response = await retryFetch(() =>
    api('/inventory/parts/adjust', {
      method: 'POST',
      headers: { 'idempotency-key': `${code}-seed` },
      body: JSON.stringify({ partId: part.id, delta: initial, reason: 'T25 基数' }),
    }),
  );
  expect(response.status).toBe(200);
  return part;
}

function adjustPart(partId: string, delta: number, key: string, reason: string) {
  return retryFetch(() =>
    api('/inventory/parts/adjust', {
      method: 'POST',
      headers: { 'idempotency-key': key },
      body: JSON.stringify({ partId, delta, reason }),
    }),
  );
}

function adjustProduct(body: Record<string, unknown>, key: string) {
  return retryFetch(() =>
    api('/inventory/products/adjust', {
      method: 'POST',
      headers: { 'idempotency-key': key },
      body: JSON.stringify(body),
    }),
  );
}

describe('T25 reliability suite', () => {
  it('20 rounds: two independent -7 requests against 10 leave exactly 3', async () => {
    for (let round = 0; round < 20; round += 1) {
      const part = await createPart(`T25-CONC-${round}`, 10);
      const [left, right] = await Promise.all([
        adjustPart(part.id, -7, `T25-CONC-${round}-a`, '并发扣减 A'),
        adjustPart(part.id, -7, `T25-CONC-${round}-b`, '并发扣减 B'),
      ]);
      expect([left.status, right.status].sort((a, b) => a - b)).toEqual([200, 409]);

      const inventory = await prisma.partInventory.findUniqueOrThrow({ where: { partId: part.id } });
      expect(inventory.quantity).toBe(3);
      const logs = await prisma.inventoryLog.findMany({ where: { partInventoryId: inventory.id } });
      expect(logs).toHaveLength(2);
      expect(logs.filter((log) => log.delta === -7)).toHaveLength(1);
    }
  }, 60_000);

  it('20 rounds: two independent +1 requests from 10 reach 12', async () => {
    for (let round = 0; round < 20; round += 1) {
      const part = await createPart(`T25-PLUS-${round}`, 10);
      const [left, right] = await Promise.all([
        adjustPart(part.id, 1, `T25-PLUS-${round}-a`, '并发入库 A'),
        adjustPart(part.id, 1, `T25-PLUS-${round}-b`, '并发入库 B'),
      ]);
      expect([left.status, right.status]).toEqual([200, 200]);

      const inventory = await prisma.partInventory.findUniqueOrThrow({ where: { partId: part.id } });
      expect(inventory.quantity).toBe(12);
      const logs = await prisma.inventoryLog.findMany({ where: { partInventoryId: inventory.id } });
      expect(logs.filter((log) => log.delta === 1)).toHaveLength(2);
    }
  }, 60_000);

  it('20 rounds: concurrent first +1 creates one product identity and two ledger rows', async () => {
    for (let round = 0; round < 20; round += 1) {
      const productName = `T25 并发成品 ${round}`;
      const body = { productName, productSpec: '规格A', delta: 1, reason: '并发首次入库' };
      const [left, right] = await Promise.all([
        adjustProduct(body, `T25-PROD-${round}-a`),
        adjustProduct(body, `T25-PROD-${round}-b`),
      ]);
      expect([left.status, right.status]).toEqual([200, 200]);

      const rows = await prisma.productInventory.findMany({ where: { productName } });
      expect(rows).toHaveLength(1);
      expect(rows[0]!.quantity).toBe(2);
      expect(await prisma.inventoryLog.count({ where: { productInventoryId: rows[0]!.id } })).toBe(2);
    }
  }, 60_000);

  it('replays a concurrent same-key request without double counting', async () => {
    for (let round = 0; round < 10; round += 1) {
      const part = await createPart(`T25-SAME-${round}`, 5);
      const key = `T25-SAME-${round}-key`;
      const calls = await Promise.all([
        adjustPart(part.id, 1, key, '同键并发'),
        adjustPart(part.id, 1, key, '同键并发'),
      ]);
      const statuses = calls.map((response) => response.status).sort((a, b) => a - b);
      expect([200, 200]).toContain(statuses[0]);
      expect(statuses[1] === 200 || statuses[1] === 409).toBe(true);

      const inventory = await prisma.partInventory.findUniqueOrThrow({ where: { partId: part.id } });
      expect(inventory.quantity).toBe(6);
      const logs = await prisma.inventoryLog.findMany({ where: { partInventoryId: inventory.id } });
      expect(logs).toHaveLength(2);
      expect(await prisma.idempotencyRecord.count({ where: { key } })).toBe(1);
    }
  }, 60_000);

  it('A32: a failure inside the ledger insert rolls back stock, audit and idempotency', async () => {
    const part = await prisma.part.create({
      data: { code: 'T25-A32-001', name: 'A32 注入配件', spec: 'M10', unit: '件' },
    });
    await prisma.$executeRawUnsafe(`
      CREATE OR REPLACE FUNCTION t25_fail_inventory_log() RETURNS trigger AS $$
      BEGIN
        IF NEW."reason" = 'A32 注入失败' THEN
          RAISE EXCEPTION 'T25 injected inventory log failure';
        END IF;
        RETURN NEW;
      END;
      $$ LANGUAGE plpgsql;
    `);
    await prisma.$executeRawUnsafe(`
      CREATE TRIGGER t25_fail_inventory_log
      BEFORE INSERT ON "InventoryLog"
      FOR EACH ROW EXECUTE FUNCTION t25_fail_inventory_log();
    `);

    let requestId = '';
    try {
      const response = await adjustPart(part.id, 5, 'T25-A32-key', 'A32 注入失败');
      expect(response.status).toBe(500);
      requestId = response.headers.get('x-request-id') ?? '';
      expect(requestId).not.toBe('');
    } finally {
      await prisma.$executeRawUnsafe('DROP TRIGGER IF EXISTS t25_fail_inventory_log ON "InventoryLog"');
      await prisma.$executeRawUnsafe('DROP FUNCTION IF EXISTS t25_fail_inventory_log()');
    }

    expect(await prisma.partInventory.count({ where: { partId: part.id } })).toBe(0);
    expect(await prisma.inventoryLog.count({ where: { partId: part.id } })).toBe(0);
    expect(await prisma.auditLog.count({ where: { resourceId: part.id } })).toBe(0);
    expect(await prisma.idempotencyRecord.count({ where: { key: 'T25-A32-key' } })).toBe(0);

    await new Promise((resolve) => setTimeout(resolve, 100));
    const failureAudit = await prisma.auditLog.findFirst({
      where: { requestId, result: 'FAILURE' },
    });
    expect(failureAudit).not.toBeNull();
    expect(failureAudit).toMatchObject({
      action: 'post.failed',
      resourceType: 'HttpRequest',
      result: 'FAILURE',
    });
    expect(failureAudit?.resourceId).toContain('/inventory/parts/adjust');
    expect(failureAudit?.metadata).toMatchObject({
      method: 'POST',
      statusCode: 500,
      errorCode: 'INTERNAL_ERROR',
    });

    const retry = await adjustPart(part.id, 5, 'T25-A32-key', 'A32 恢复后重试');
    expect(retry.status).toBe(200);
    expect((await prisma.partInventory.findUniqueOrThrow({ where: { partId: part.id } })).quantity).toBe(5);
    expect(await prisma.inventoryLog.count({ where: { partId: part.id } })).toBe(1);
  }, 30_000);
});
