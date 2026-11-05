import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { AppError } from '../../src/common/errors.js';
import { runIdempotent } from '../../src/common/idempotency.js';
import { writeAudit } from '../../src/common/audit.js';
import { prisma } from '../../src/common/db.js';
import { assertDatabaseReachable, resetDatabase } from './helper.js';

beforeAll(async () => {
  await assertDatabaseReachable();
});

beforeEach(async () => {
  await resetDatabase();
});

afterAll(async () => {
  await prisma.$disconnect();
});

describe('runIdempotent', () => {
  it('executes once and replays the stored response for the same key and body', async () => {
    let calls = 0;
    const handler = async () => {
      calls += 1;
      return { statusCode: 201, body: { id: 'order-1', call: calls } };
    };

    const first = await runIdempotent({
      scope: 'orders:create',
      key: 'key-replay-1',
      request: { b: 2, a: 1 },
      handler,
    });
    // Same payload, different key order: must be treated as the same request.
    const second = await runIdempotent({
      scope: 'orders:create',
      key: 'key-replay-1',
      request: { a: 1, b: 2 },
      handler,
    });

    expect(first).toMatchObject({ statusCode: 201, body: { id: 'order-1', call: 1 }, replayed: false });
    expect(second).toMatchObject({ statusCode: 201, body: { id: 'order-1', call: 1 }, replayed: true });
    expect(calls).toBe(1);
    expect(await prisma.idempotencyRecord.count()).toBe(1);
  });

  it('rejects the same key with a different body (409) without executing', async () => {
    let calls = 0;
    const handler = async () => {
      calls += 1;
      return { statusCode: 200, body: { ok: true } };
    };

    await runIdempotent({ scope: 'orders:create', key: 'key-conflict', request: { a: 1 }, handler });

    await expect(
      runIdempotent({ scope: 'orders:create', key: 'key-conflict', request: { a: 2 }, handler }),
    ).rejects.toMatchObject({ code: 'IDEMPOTENCY_KEY_REUSED', statusCode: 409 });

    expect(calls).toBe(1);
  });

  it('releases the key when the handler fails, so a corrected retry works', async () => {
    await expect(
      runIdempotent({
        scope: 'orders:create',
        key: 'key-retry',
        request: { a: 1 },
        handler: async () => {
          throw new AppError('VALIDATION_ERROR', 400, '数量必须为正数');
        },
      }),
    ).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });

    expect(await prisma.idempotencyRecord.count()).toBe(0);

    const retried = await runIdempotent({
      scope: 'orders:create',
      key: 'key-retry',
      request: { a: 2 },
      handler: async () => ({ statusCode: 201, body: { id: 'order-2' } }),
    });
    expect(retried.replayed).toBe(false);
    expect(retried.body).toEqual({ id: 'order-2' });
  });

  it('runs the handler exactly once under concurrent requests with the same key', async () => {
    let calls = 0;
    const handler = async () => {
      calls += 1;
      await new Promise((resolve) => setTimeout(resolve, 150));
      return { statusCode: 201, body: { id: 'order-concurrent', calls } };
    };

    const results = await Promise.all(
      Array.from({ length: 5 }, () =>
        runIdempotent({
          scope: 'orders:create',
          key: 'key-concurrent',
          request: { a: 1 },
          handler,
        }),
      ),
    );

    expect(calls).toBe(1);
    expect(results.filter((result) => !result.replayed)).toHaveLength(1);
    expect(new Set(results.map((result) => JSON.stringify(result.body))).size).toBe(1);
    expect(await prisma.idempotencyRecord.count()).toBe(1);
  });

  it('keeps keys independent per scope and per resource', async () => {
    let calls = 0;
    const handler = async () => {
      calls += 1;
      return { statusCode: 200, body: { calls } };
    };

    await runIdempotent({ scope: 'scope-a', key: 'shared-key', request: {}, handler });
    await runIdempotent({ scope: 'scope-b', key: 'shared-key', request: {}, handler });
    await runIdempotent({
      scope: 'scope-a',
      key: 'resource-key',
      resourceId: 'res-2',
      request: {},
      handler,
    });

    expect(calls).toBe(3);
    expect(await prisma.idempotencyRecord.count()).toBe(3);
  });

  it('reuses an expired key instead of replaying its response', async () => {
    await prisma.idempotencyRecord.create({
      data: {
        scope: 'orders:create',
        key: 'key-expired',
        requestHash: 'old-hash',
        status: 'COMPLETED',
        responseStatus: 200,
        responseBody: { stale: true },
        expiresAt: new Date(Date.now() - 1_000),
      },
    });

    let calls = 0;
    const result = await runIdempotent({
      scope: 'orders:create',
      key: 'key-expired',
      request: { a: 1 },
      handler: async () => {
        calls += 1;
        return { statusCode: 201, body: { fresh: true } };
      },
    });

    expect(calls).toBe(1);
    expect(result).toMatchObject({ replayed: false, body: { fresh: true } });
    expect(await prisma.idempotencyRecord.count()).toBe(1);
  });
});

describe('writeAudit', () => {
  it('persists a redacted snapshot and never stores secrets', async () => {
    await writeAudit(prisma, {
      actorId: 'user-1',
      action: 'order.create',
      resourceType: 'Order',
      resourceId: 'order-1',
      requestId: 'req-1',
      result: 'SUCCESS',
      before: { priceCents: 100, password: 'hunter2', nested: { token: 'abc-secret' } },
      after: { status: 'PENDING_PURCHASE', cookie: 'session=xyz' },
      metadata: { authorization: 'Bearer top-secret', note: 'ok' },
      ip: '127.0.0.1',
    });

    const row = await prisma.auditLog.findFirstOrThrow();
    expect(row.action).toBe('order.create');
    expect(row.result).toBe('SUCCESS');
    expect(row.before).toMatchObject({
      priceCents: 100,
      password: '[REDACTED]',
      nested: { token: '[REDACTED]' },
    });
    expect(row.after).toMatchObject({ status: 'PENDING_PURCHASE', cookie: '[REDACTED]' });
    expect(row.metadata).toMatchObject({ authorization: '[REDACTED]', note: 'ok' });

    const serialized = JSON.stringify(row);
    for (const secret of ['hunter2', 'abc-secret', 'session=xyz', 'top-secret']) {
      expect(serialized).not.toContain(secret);
    }
  });

  it('writes through a transaction client together with the business change', async () => {
    await runIdempotent({
      scope: 'audit:tx',
      key: 'key-audit-tx',
      request: { a: 1 },
      handler: async (tx) => {
        await writeAudit(tx, {
          action: 'inventory.adjust',
          resourceType: 'PartInventory',
          resourceId: 'part-1',
          result: 'SUCCESS',
          after: { delta: 5 },
        });
        return { statusCode: 200, body: { ok: true } };
      },
    });

    expect(await prisma.auditLog.count()).toBe(1);
    expect(await prisma.idempotencyRecord.count()).toBe(1);
  });
});
