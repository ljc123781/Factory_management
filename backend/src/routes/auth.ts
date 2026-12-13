import type { Department, AdminUser } from '@prisma/client';
import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import { prisma } from '../common/db.js';
import { AppError } from '../common/errors.js';
import { writeAudit } from '../common/audit.js';
import { verifyPassword } from '../auth/password.js';
import { departmentMatchesRole } from '../auth/policy.js';
import {
  clearLoginFailures,
  loginThrottleKey,
  recordLoginFailure,
  retryAfterSeconds,
} from '../auth/login-throttle.js';
import {
  SESSION_COOKIE_NAME,
  clearSessionCookie,
  createSession,
  hashSessionToken,
  requireAuth,
  resolveSession,
  setSessionCookie,
} from '../auth/session.js';

/**
 * A real scrypt hash used only to keep the "unknown email" path as expensive as
 * the "wrong password" path; otherwise response time reveals which emails exist.
 */
const DUMMY_PASSWORD_HASH =
  'scrypt$16384$8$1$4fTugNSXzgvpzDWRg0HRAg$HoP9-4kAJNDOIlPUwV0TqAy0SIQBRERivQsRTNEbdpP2eh9Wiws8B41AelkoTppttgxmXrgbGDTbs2qr9TaJtg';

const loginSchema = z.object({
  email: z.string().trim().max(254).pipe(z.email()),
  password: z.string().min(1).max(1024),
});

const invalidCredentials = () => new AppError('INVALID_CREDENTIALS', 401, '邮箱或密码不正确');

function publicUser(user: AdminUser & { department: Department | null }) {
  return {
    id: user.id,
    email: user.email,
    name: user.name,
    role: user.role,
    department: user.department
      ? {
          id: user.department.id,
          code: user.department.code,
          name: user.department.name,
          category: user.department.category,
        }
      : null,
  };
}

export const authRoutes: FastifyPluginAsync = async (app) => {
  app.post('/api/v1/auth/login', async (request, reply) => {
    reply.header('cache-control', 'no-store');
    const { email, password } = loginSchema.parse(request.body);
    const normalizedEmail = email.toLowerCase();
    const throttleKey = loginThrottleKey(request.ip, normalizedEmail);
    const retryAfter = retryAfterSeconds(throttleKey);
    if (retryAfter > 0) {
      reply.header('retry-after', String(retryAfter));
      throw new AppError('LOGIN_RATE_LIMITED', 429, '登录尝试过多，请稍后再试', { retryAfterSeconds: retryAfter });
    }

    const user = await prisma.adminUser.findUnique({
      where: { email: normalizedEmail },
      include: { department: true },
    });

    if (!user) {
      await verifyPassword(password, DUMMY_PASSWORD_HASH);
      recordLoginFailure(throttleKey);
      request.log.warn({ requestId: request.id }, 'login failed: unknown account');
      throw invalidCredentials();
    }

    const passwordOk = await verifyPassword(password, user.passwordHash);
    if (!passwordOk || !user.active) {
      recordLoginFailure(throttleKey);
      request.log.warn({ requestId: request.id, userId: user.id }, 'login failed: bad password or inactive account');
      throw invalidCredentials();
    }

    // The database cannot express "QC must belong to a QC department"; reject a
    // misconfigured account before it can receive a session.
    if (!departmentMatchesRole(user.role, user.department)) {
      request.log.error({ requestId: request.id, userId: user.id }, 'login refused: role/department mismatch');
      throw new AppError('ACCOUNT_MISCONFIGURED', 403, '账号配置异常，请联系管理员');
    }

    // A successful login clears the failure window for this ip/email pair.
    clearLoginFailures(throttleKey);

    // Opportunistic cleanup keeps the table bounded without a background job.
    await prisma.session.deleteMany({ where: { userId: user.id, expiresAt: { lt: new Date() } } });

    const session = await createSession(user.id, {
      ip: request.ip,
      userAgent: request.headers['user-agent'] ?? null,
    });
    setSessionCookie(reply, session.token, session.expiresAt);

    try {
      await writeAudit(prisma, {
        actorId: user.id,
        action: 'auth.login',
        resourceType: 'AdminUser',
        resourceId: user.id,
        requestId: request.id,
        result: 'SUCCESS',
        ip: request.ip,
        metadata: { role: user.role },
      });
    } catch (error) {
      // Login already succeeded; an audit outage must not turn it into a 500.
      request.log.error({ err: error, requestId: request.id }, 'audit write failed after login');
    }

    return reply.code(200).send({
      user: publicUser(user),
      expiresAt: session.expiresAt.toISOString(),
    });
  });

  app.post('/api/v1/auth/logout', async (request, reply) => {
    reply.header('cache-control', 'no-store');
    const token = request.cookies[SESSION_COOKIE_NAME];

    if (token) {
      const session = await resolveSession(token);
      const revoked = await prisma.session.updateMany({
        where: { tokenHash: hashSessionToken(token), revokedAt: null },
        data: { revokedAt: new Date() },
      });

      if (session && revoked.count > 0) {
        try {
          await writeAudit(prisma, {
            actorId: session.user.id,
            action: 'auth.logout',
            resourceType: 'AdminUser',
            resourceId: session.user.id,
            requestId: request.id,
            result: 'SUCCESS',
            ip: request.ip,
          });
        } catch (error) {
          request.log.error({ err: error, requestId: request.id }, 'audit write failed after logout');
        }
      }
    }

    clearSessionCookie(reply);
    return reply.code(204).send();
  });

  app.get('/api/v1/auth/me', async (request, reply) => {
    reply.header('cache-control', 'no-store');
    const session = await requireAuth(request, reply);
    return reply.code(200).send({
      user: session.user,
      expiresAt: session.expiresAt.toISOString(),
    });
  });
};
