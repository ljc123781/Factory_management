import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { prisma } from '../../src/common/db.js';
import { seedIdentityData } from '../../src/auth/seed.js';import { createSession, SESSION_COOKIE_NAME, type AuthUser } from '../../src/auth/session.js';
import { authenticate, requireDepartmentScope, requireRole } from '../../src/auth/guards.js';
import { COST_FIELDS, assertNoFields, projectFields } from '../../src/auth/projection.js';
import { resetDatabase, startTestServer, type TestServer } from './helper.js';

/**
 * These fixture routes exist only in this test process. They are mounted on
 * the real app (cookie plugin, error handler, session lookup) before listen, so
 * the guards are exercised over real HTTP without adding demo endpoints to the
 * production route table.
 */
const TASK_ID = 'task-a';
const TASK_BASE_FIELDS = ['id', 'orderNo', 'departmentId', 'productName', 'quantity', 'dueDate', 'item'];
const ITEM_FIELDS = ['id', 'name', 'spec', 'quantity'];

function buildTaskView(user: AuthUser, departmentId: string) {
  const fields = [...TASK_BASE_FIELDS];
  if (user.role === 'PRODUCTION') fields.push('processPriceCents');
  if (user.role === 'ADMIN') fields.push('purchasePriceCents', 'salePriceCents', 'profitCents');

  const task = {
    id: TASK_ID,
    orderNo: 'SO-2026-0001',
    departmentId,
    productName: '支架',
    quantity: 100,
    dueDate: '2026-11-20',
    purchasePriceCents: 25200,
    salePriceCents: 125000,
    profitCents: 87800,
    processPriceCents: 120,
    internalNote: 'never serialized',
    item: { id: 'item-1', name: '支架', spec: 'M8', quantity: 100, salePriceCents: 125000 },
  };

  const body = {
    ...projectFields(task, fields),
    item: projectFields(task.item, ITEM_FIELDS),
  };
  if (user.role !== 'ADMIN') {
    const forbiddenCosts: readonly string[] =
      user.role === 'PRODUCTION' ? COST_FIELDS.filter((field) => field !== 'processPriceCents') : COST_FIELDS;
    assertNoFields(body, forbiddenCosts);
  }
  return body;
}

function registerGuardFixtures(app: FastifyInstance): void {
  app.get('/test/me', { preHandler: [authenticate] }, async (request) => ({
    user: request.auth!.user,
  }));

  app.get('/test/admin', { preHandler: [requireRole('ADMIN')] }, async () => ({ ok: true }));

  app.post('/test/admin', { preHandler: [requireRole('ADMIN')] }, async () => ({ ok: true }));

  app.get('/test/task-preview', { preHandler: [authenticate] }, async (request, reply) =>
    reply.send(buildTaskView(request.auth!.user, 'preview')),
  );

  app.get<{ Params: { departmentId: string } }>(
    '/test/tasks/:departmentId',
    { preHandler: [requireDepartmentScope()] },
    async (request, reply) => reply.send(buildTaskView(request.auth!.user, request.params.departmentId)),
  );
}

let server: TestServer;

beforeAll(async () => {
  server = await startTestServer(registerGuardFixtures);
});

afterAll(async () => {
  await server.close();
});

beforeEach(async () => {
  await resetDatabase();
  await seedIdentityData(prisma);
});

interface DepartmentRow {
  id: string;
  code: string;
}

async function department(code: string): Promise<DepartmentRow> {
  return prisma.department.findUniqueOrThrow({ where: { code }, select: { id: true, code: true } });
}

async function cookieFor(email: string): Promise<string> {
  const user = await prisma.adminUser.findUniqueOrThrow({ where: { email } });
  const { token } = await createSession(user.id);
  return `${SESSION_COOKIE_NAME}=${token}`;
}

function get(path: string, cookie?: string, headers: Record<string, string> = {}) {
  return fetch(`${server.baseUrl}${path}`, {
    headers: { ...(cookie ? { cookie } : {}), ...headers },
  });
}

describe('authentication guard', () => {
  it('rejects an anonymous request with 401 and the standard error body', async () => {
    const response = await get('/test/me');
    expect(response.status).toBe(401);
    const body = (await response.json() as any) as { error: { code: string }; requestId: string };
    expect(body.error.code).toBe('UNAUTHENTICATED');
    expect(body.requestId).toBeTruthy();
  });

  it('resolves the seeded identity from a real session cookie', async () => {
    const cookie = await cookieFor('pro-a@factory.local');
    const response = await get('/test/me', cookie);
    expect(response.status).toBe(200);
    const body = (await response.json() as any) as { user: { email: string; role: string; department: { code: string } } };
    expect(body.user).toMatchObject({ email: 'pro-a@factory.local', role: 'PRODUCTION' });
    expect(body.user.department.code).toBe('PROD-A');
    expect(JSON.stringify(body)).not.toContain('passwordHash');
  });

  it('rejects a fabricated session token', async () => {
    const response = await get('/test/me', `${SESSION_COOKIE_NAME}=not-a-real-token`);
    expect(response.status).toBe(401);
  });
});

describe('role guard', () => {
  it('forbids a site role from an admin-only route', async () => {
    const cookie = await cookieFor('qc@factory.local');
    const response = await get('/test/admin', cookie);
    expect(response.status).toBe(403);
    expect(((await response.json() as any) as { error: { code: string } }).error.code).toBe('FORBIDDEN');
  });

  it('allows the administrator', async () => {
    const cookie = await cookieFor('admin@factory.local');
    expect((await get('/test/admin', cookie)).status).toBe(200);
  });

  it('ignores a forged x-role header without a session', async () => {
    const response = await get('/test/admin', undefined, { 'x-role': 'ADMIN', 'x-user-id': 'anything' });
    expect(response.status).toBe(401);
  });

  it('does not let a body actorId impersonate the administrator', async () => {
    const cookie = await cookieFor('pack@factory.local');
    const response = await fetch(`${server.baseUrl}/test/admin`, {
      method: 'POST',
      headers: { cookie, 'content-type': 'application/json' },
      body: JSON.stringify({ actorId: 'admin', role: 'ADMIN' }),
    });
    expect(response.status).toBe(403);
  });

  it('still lets a QC account read its own identity', async () => {
    const cookie = await cookieFor('qc@factory.local');
    expect((await get('/test/me', cookie)).status).toBe(200);
  });
});

describe('department object guard', () => {
  it('allows a production user to read their own department', async () => {
    const proA = await department('PROD-A');
    const cookie = await cookieFor('pro-a@factory.local');
    const response = await get(`/test/tasks/${proA.id}`, cookie);
    expect(response.status).toBe(200);
    expect(((await response.json() as any) as { departmentId: string }).departmentId).toBe(proA.id);
  });

  it('forbids PRO-A from reading a PRO-B task', async () => {
    const proB = await department('PROD-B');
    const cookie = await cookieFor('pro-a@factory.local');
    const response = await get(`/test/tasks/${proB.id}`, cookie);
    expect(response.status).toBe(403);
    expect(((await response.json() as any) as { error: { code: string } }).error.code).toBe('FORBIDDEN');
  });

  it('forbids QC and logistics from production department resources', async () => {
    const proA = await department('PROD-A');
    for (const email of ['qc@factory.local', 'logistics@factory.local', 'pack@factory.local']) {
      const cookie = await cookieFor(email);
      expect((await get(`/test/tasks/${proA.id}`, cookie)).status).toBe(403);
    }
  });

  it('lets the administrator read any department', async () => {
    const proB = await department('PROD-B');
    const cookie = await cookieFor('admin@factory.local');
    expect((await get(`/test/tasks/${proB.id}`, cookie)).status).toBe(200);
  });

  it('rejects an anonymous department request with 401, not 403', async () => {
    const proA = await department('PROD-A');
    expect((await get(`/test/tasks/${proA.id}`)).status).toBe(401);
  });
});

describe('field projection over HTTP', () => {
  it('removes purchase price, sale price and profit from a site response', async () => {
    const cookie = await cookieFor('qc@factory.local');
    const response = await get('/test/task-preview', cookie);
    expect(response.status).toBe(200);
    const text = await response.text();
    expect(text).not.toContain('purchasePriceCents');
    expect(text).not.toContain('salePriceCents');
    expect(text).not.toContain('profitCents');
    expect(text).not.toContain('processPriceCents');
    expect(text).toContain('productName');
  });

  it('shows the process price to production but not purchase/sale/profit', async () => {
    const cookie = await cookieFor('pro-a@factory.local');
    const body = (await (await get('/test/task-preview', cookie)).json() as any) as Record<string, unknown>;
    expect(body.processPriceCents).toBe(120);
    expect(body).not.toHaveProperty('purchasePriceCents');
    expect(body).not.toHaveProperty('salePriceCents');
    expect(body).not.toHaveProperty('profitCents');
    expect(body.item).not.toHaveProperty('salePriceCents');
  });

  it('keeps the administrator cost fields while still allowing an allowlist', async () => {
    const cookie = await cookieFor('admin@factory.local');
    const body = (await (await get('/test/task-preview', cookie)).json() as any) as Record<string, unknown>;
    expect(body.purchasePriceCents).toBe(25200);
    expect(body.salePriceCents).toBe(125000);
    expect(body.profitCents).toBe(87800);
  });

  it('does not leak extra fixture fields that are not in the allowlist', async () => {
    const cookie = await cookieFor('pro-a@factory.local');
    const text = await (await get('/test/task-preview', cookie)).text();
    expect(text).not.toContain('internalNote');
  });
});
