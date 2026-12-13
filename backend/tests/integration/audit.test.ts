import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { prisma } from '../../src/common/db.js';
import { seedIdentityData } from '../../src/auth/seed.js';
import { SESSION_COOKIE_NAME, createSession } from '../../src/auth/session.js';
import { resetDatabase, startTestServer, type TestServer } from './helper.js';
import { readJson, type ApiErrorBody, type DataBody } from './http.js';

let server: TestServer;
let adminCookie: string;
let qcCookie: string;
let adminId: string;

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
  adminId = admin.id;
  adminCookie = `${SESSION_COOKIE_NAME}=${(await createSession(admin.id)).token}`;
  qcCookie = `${SESSION_COOKIE_NAME}=${(await createSession(qc.id)).token}`;
});

describe('T32 audit trail', () => {
  it('associates a successful write with its requestId, actor, resource and time', async () => {
    const response = await api('/customers', {
      method: 'POST',
      headers: { 'x-request-id': 'a30-success' },
      body: JSON.stringify({ code: 'C-A30', name: '审计客户' }),
    });
    expect(response.status).toBe(201);
    expect(response.headers.get('x-request-id')).toBe('a30-success');
    const customer = (await readJson<DataBody<{ id: string }>>(response)).data;

    const audit = await prisma.auditLog.findFirstOrThrow({ where: { requestId: 'a30-success' } });
    expect(audit).toMatchObject({
      actorId: adminId,
      action: 'customer.create',
      resourceType: 'Customer',
      resourceId: customer.id,
      result: 'SUCCESS',
    });
    expect(audit.createdAt).toBeInstanceOf(Date);
    expect((audit.after as { code: string }).code).toBe('C-A30');
  });

  it('records a failed mutation durably without persisting its body or secrets', async () => {
    const response = await api('/customers', {
      method: 'POST',
      headers: { 'x-request-id': 'a30-failure' },
      body: JSON.stringify({
        code: 'C-BAD',
        name: '',
        password: 'DoNotLogMe!',
        token: 'token-do-not-log',
      }),
    });
    expect(response.status).toBe(400);
    expect((await readJson<ApiErrorBody>(response)).error.code).toBe('VALIDATION_ERROR');

    const audit = await prisma.auditLog.findFirstOrThrow({ where: { requestId: 'a30-failure' } });
    expect(audit).toMatchObject({
      actorId: adminId,
      action: 'post.failed',
      resourceType: 'HttpRequest',
      resourceId: '/api/v1/customers',
      result: 'FAILURE',
    });
    expect(audit.before).toBeNull();
    expect(audit.after).toBeNull();
    expect(audit.metadata).toMatchObject({
      method: 'POST',
      statusCode: 400,
      errorCode: 'VALIDATION_ERROR',
    });

    const serialized = JSON.stringify(audit);
    expect(serialized).not.toContain('DoNotLogMe!');
    expect(serialized).not.toContain('token-do-not-log');
    expect(serialized).not.toContain('password');
  });

  it('never stores login secrets in success or failure audits', async () => {
    const login = (password: string, requestId: string) =>
      fetch(`${server.baseUrl}/api/v1/auth/login`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-request-id': requestId },
        body: JSON.stringify({ email: 'admin@factory.local', password }),
      });

    expect((await login('Factory123!', 'a30-login-ok')).status).toBe(200);
    expect((await login('WrongPassword!', 'a30-login-bad')).status).toBe(401);

    const success = await prisma.auditLog.findFirstOrThrow({
      where: { action: 'auth.login', requestId: 'a30-login-ok' },
    });
    expect(success.result).toBe('SUCCESS');
    expect(success.actorId).toBe(adminId);

    const failure = await prisma.auditLog.findFirstOrThrow({ where: { requestId: 'a30-login-bad' } });
    expect(failure).toMatchObject({ action: 'post.failed', result: 'FAILURE', resourceType: 'HttpRequest' });
    expect(failure.metadata).toMatchObject({ statusCode: 401, errorCode: 'INVALID_CREDENTIALS' });

    const serialized = JSON.stringify(await prisma.auditLog.findMany());
    expect(serialized).not.toContain('Factory123!');
    expect(serialized).not.toContain('WrongPassword!');
    expect(serialized).not.toContain('postgresql://');
  });

  it('exposes no endpoint that can update or delete an audit row', async () => {
    const created = await api('/customers', {
      method: 'POST',
      body: JSON.stringify({ code: 'C-IMMUTABLE', name: '不可变审计' }),
    });
    const customer = (await readJson<DataBody<{ id: string }>>(created)).data;
    const audit = await prisma.auditLog.findFirstOrThrow({ where: { resourceId: customer.id } });
    const before = await prisma.auditLog.count();

    for (const cookie of [adminCookie, qcCookie]) {
      for (const method of ['PATCH', 'PUT', 'DELETE']) {
        const response = await api(`/audit-logs/${audit.id}`, {
          method,
          body: JSON.stringify({ result: 'TAMPERED' }),
        }, cookie);
        expect(response.status).toBe(404);
        expect((await readJson<ApiErrorBody>(response)).error.code).toBe('ROUTE_NOT_FOUND');
      }
    }

    expect(await prisma.auditLog.count()).toBe(before);
    const unchanged = await prisma.auditLog.findUniqueOrThrow({ where: { id: audit.id } });
    expect(unchanged.result).toBe('SUCCESS');
  });
});
