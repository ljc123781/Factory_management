import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { prisma } from '../../src/common/db.js';
import { DEFAULT_SEED_PASSWORD, seedIdentityData } from '../../src/auth/seed.js';
import {
  SESSION_COOKIE_NAME,
  createSession,
  hashSessionToken,
} from '../../src/auth/session.js';
import { resetDatabase, startTestServer, type TestServer } from './helper.js';
import { readJson, type ApiErrorBody } from './http.js';

let server: TestServer;

beforeAll(async () => {
  server = await startTestServer();
});

afterAll(async () => {
  await server.close();
});

beforeEach(async () => {
  await resetDatabase();
  await seedIdentityData(prisma);
});

interface LoginBody {
  user?: { id: string; role: string; department: { code: string } | null };
  error?: ApiErrorBody['error'];
}

interface LoginResult {
  response: Response;
  body: LoginBody;
  setCookie: string;
  cookie: string;
}

async function login(email: string, password = DEFAULT_SEED_PASSWORD): Promise<LoginResult> {
  const response = await fetch(`${server.baseUrl}/api/v1/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email, password }),
  });
  const setCookie = response.headers.getSetCookie().join('\n');
  return {
    response,
    body: await readJson<LoginBody>(response),
    setCookie,
    cookie: setCookie.split(';')[0] ?? '',
  };
}

function me(cookie?: string) {
  return fetch(`${server.baseUrl}/api/v1/auth/me`, {
    headers: cookie ? { cookie } : {},
  });
}

describe('POST /api/v1/auth/login', () => {
  it('signs in a seeded account and sets an HttpOnly SameSite=Lax cookie', async () => {
    const { response, body, setCookie } = await login('admin@factory.local');

    expect(response.status).toBe(200);
    expect(body.user).toMatchObject({ role: 'ADMIN', department: null });
    expect(JSON.stringify(body)).not.toContain('passwordHash');
    expect(setCookie).toContain(`${SESSION_COOKIE_NAME}=`);
    expect(setCookie).toContain('HttpOnly');
    expect(setCookie).toContain('SameSite=Lax');
    expect(setCookie).toContain('Path=/');
    expect(setCookie).toMatch(/Max-Age=\d+/);
    expect(response.headers.get('x-content-type-options')).toBe('nosniff');
    expect(response.headers.get('x-frame-options')).toBe('DENY');
    expect(response.headers.get('content-security-policy')).toContain("default-src 'none'");
  });

  it('stores only the SHA-256 hash of the session token', async () => {
    const { cookie } = await login('admin@factory.local');
    const token = cookie.split('=').slice(1).join('=');

    const session = await prisma.session.findFirstOrThrow();
    expect(session.tokenHash).toMatch(/^[0-9a-f]{64}$/);
    expect(session.tokenHash).not.toBe(token);
    expect(session.tokenHash).toBe(hashSessionToken(token));
    expect(session.userId).toBeTruthy();
    expect(session.expiresAt.getTime()).toBeGreaterThan(Date.now());
  });

  it('returns the same generic error for a wrong password and an unknown email', async () => {
    const wrongPassword = await login('admin@factory.local', 'not-the-password');
    const unknownEmail = await login('nobody@factory.local');

    expect(wrongPassword.response.status).toBe(401);
    expect(unknownEmail.response.status).toBe(401);
    expect(wrongPassword.body.error?.code).toBe('INVALID_CREDENTIALS');
    expect(unknownEmail.body.error).toEqual(wrongPassword.body.error);
    expect(wrongPassword.setCookie).toBe('');
    expect(unknownEmail.setCookie).toBe('');
  });

  it('rejects an inactive account with the same generic error', async () => {
    await prisma.adminUser.update({
      where: { email: 'logistics@factory.local' },
      data: { active: false },
    });

    const { response, body } = await login('logistics@factory.local');
    expect(response.status).toBe(401);
    expect(body.error?.code).toBe('INVALID_CREDENTIALS');
  });

  it('refuses an account whose department category does not match its role', async () => {
    const production = await prisma.department.findUniqueOrThrow({ where: { code: 'PROD-A' } });
    await prisma.adminUser.update({
      where: { email: 'qc@factory.local' },
      data: { departmentId: production.id },
    });

    const { response, body, setCookie } = await login('qc@factory.local');
    expect(response.status).toBe(403);
    expect(body.error?.code).toBe('ACCOUNT_MISCONFIGURED');
    expect(setCookie).toBe('');
  });

  it('refuses an account in an inactive department', async () => {
    await prisma.department.update({ where: { code: 'QC' }, data: { active: false } });

    const { response, body } = await login('qc@factory.local');
    expect(response.status).toBe(403);
    expect(body.error?.code).toBe('ACCOUNT_MISCONFIGURED');
  });

  it('rate limits repeated failed logins without locking the account', async () => {
    const email = 'ratelimit@factory.local';
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const failed = await login(email, 'not-the-password');
      expect(failed.response.status).toBe(401);
    }

    const blocked = await login(email, 'not-the-password');
    expect(blocked.response.status).toBe(429);
    expect(blocked.body.error?.code).toBe('LOGIN_RATE_LIMITED');
    expect(Number(blocked.response.headers.get('retry-after'))).toBeGreaterThan(0);
    expect(blocked.setCookie).toBe('');
  });

  it('validates the request body', async () => {
    const missing = await fetch(`${server.baseUrl}/api/v1/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: 'admin@factory.local' }),
    });
    expect(missing.status).toBe(400);
    expect((await readJson<ApiErrorBody>(missing)).error.code).toBe('VALIDATION_ERROR');

    const invalidEmail = await login('not-an-email');
    expect(invalidEmail.response.status).toBe(400);
  });
});

describe('GET /api/v1/auth/me', () => {
  it('returns the current identity for a valid cookie', async () => {
    const { cookie, body } = await login('pro-a@factory.local');
    const response = await me(cookie);

    expect(response.status).toBe(200);
    const payload = await readJson<{ user: { id: string; email: string; role: string } }>(response);
    expect(payload.user.id).toBe(body.user?.id);
    expect(payload.user).toMatchObject({ email: 'pro-a@factory.local', role: 'PRODUCTION' });
  });

  it('returns 401 without a cookie', async () => {
    const response = await me();
    expect(response.status).toBe(401);
    expect((await readJson<ApiErrorBody>(response)).error.code).toBe('UNAUTHENTICATED');
  });

  it('reads role and active flag from the database on every request', async () => {
    const { cookie } = await login('pack@factory.local');

    await prisma.adminUser.update({
      where: { email: 'pack@factory.local' },
      data: { name: '包装专员（已改名）' },
    });
    const renamed = await me(cookie);
    expect((await readJson<{ user: { name: string } }>(renamed)).user.name).toBe('包装专员（已改名）');

    await prisma.adminUser.update({
      where: { email: 'pack@factory.local' },
      data: { active: false },
    });
    const disabled = await me(cookie);
    expect(disabled.status).toBe(401);
  });

  it('rejects an expired session', async () => {
    const user = await prisma.adminUser.findUniqueOrThrow({ where: { email: 'qc@factory.local' } });
    const { token } = await createSession(user.id);
    await prisma.session.update({
      where: { tokenHash: hashSessionToken(token) },
      data: { expiresAt: new Date(Date.now() - 1000) },
    });

    const response = await me(`${SESSION_COOKIE_NAME}=${token}`);
    expect(response.status).toBe(401);
  });

  it('rejects a revoked session', async () => {
    const { cookie } = await login('qc@factory.local');
    await fetch(`${server.baseUrl}/api/v1/auth/logout`, { method: 'POST', headers: { cookie } });

    const response = await me(cookie);
    expect(response.status).toBe(401);
  });
});

describe('POST /api/v1/auth/logout', () => {
  it('revokes the session, clears the cookie, and is idempotent', async () => {
    const { cookie } = await login('logistics@factory.local');

    const first = await fetch(`${server.baseUrl}/api/v1/auth/logout`, {
      method: 'POST',
      headers: { cookie },
    });
    expect(first.status).toBe(204);
    const cleared = first.headers.getSetCookie().join('\n');
    expect(cleared).toContain(`${SESSION_COOKIE_NAME}=;`);
    expect(cleared).toMatch(/Max-Age=0|Expires=Thu, 01 Jan 1970/);

    const session = await prisma.session.findFirstOrThrow();
    expect(session.revokedAt).not.toBeNull();

    const second = await fetch(`${server.baseUrl}/api/v1/auth/logout`, {
      method: 'POST',
      headers: { cookie },
    });
    expect(second.status).toBe(204);
  });
});

describe('login audit', () => {
  it('records a successful login and a logout without leaking secrets', async () => {
    const { cookie, body } = await login('admin@factory.local');

    const loginAudit = await prisma.auditLog.findFirstOrThrow({ where: { action: 'auth.login' } });
    expect(loginAudit.actorId).toBe(body.user?.id);
    expect(loginAudit.result).toBe('SUCCESS');
    expect(JSON.stringify(loginAudit)).not.toContain(DEFAULT_SEED_PASSWORD);

    await fetch(`${server.baseUrl}/api/v1/auth/logout`, { method: 'POST', headers: { cookie } });
    const logoutAudit = await prisma.auditLog.findFirstOrThrow({ where: { action: 'auth.logout' } });
    expect(logoutAudit.actorId).toBe(body.user?.id);
    expect(logoutAudit.result).toBe('SUCCESS');
  });
});
