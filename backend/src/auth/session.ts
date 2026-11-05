import { createHash, randomBytes } from 'node:crypto';
import type { Department, DepartmentCategory, Role } from '@prisma/client';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { config } from '../config.js';
import { prisma } from '../common/db.js';
import { unauthorized } from '../common/errors.js';
import { departmentMatchesRole } from './policy.js';

export const SESSION_COOKIE_NAME = 'factory_session';
export const SESSION_TTL_MS = config.sessionTtlHours * 60 * 60 * 1000;
const LAST_SEEN_REFRESH_MS = 5 * 60 * 1000;

export interface AuthUser {
  id: string;
  email: string;
  name: string;
  role: Role;
  department: {
    id: string;
    code: string;
    name: string;
    category: DepartmentCategory;
  } | null;
}

export interface AuthSession {
  sessionId: string;
  expiresAt: Date;
  user: AuthUser;
}

export function generateSessionToken(): string {
  return randomBytes(32).toString('base64url');
}

export function hashSessionToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

const cookieOptions = {
  httpOnly: true,
  sameSite: 'lax' as const,
  path: '/',
  secure: config.isProduction,
};

export function setSessionCookie(reply: FastifyReply, token: string, expiresAt: Date): void {
  reply.setCookie(SESSION_COOKIE_NAME, token, {
    ...cookieOptions,
    expires: expiresAt,
    maxAge: Math.floor(SESSION_TTL_MS / 1000),
  });
}

export function clearSessionCookie(reply: FastifyReply): void {
  reply.clearCookie(SESSION_COOKIE_NAME, cookieOptions);
}

export async function createSession(
  userId: string,
  meta: { ip?: string | null; userAgent?: string | null } = {},
): Promise<{ token: string; expiresAt: Date }> {
  const token = generateSessionToken();
  const expiresAt = new Date(Date.now() + SESSION_TTL_MS);
  await prisma.session.create({
    data: {
      tokenHash: hashSessionToken(token),
      userId,
      expiresAt,
      ip: meta.ip ?? null,
      userAgent: meta.userAgent ?? null,
    },
  });
  return { token, expiresAt };
}

function toAuthUser(user: {
  id: string;
  email: string;
  name: string;
  role: Role;
  department: Department | null;
}): AuthUser {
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

/**
 * Resolve a cookie token to the current user on every request. Roles and
 * active flags are deliberately read from the database instead of cached in a
 * JWT, so disabling an account or moving it between departments takes effect on
 * the next request.
 */
export async function resolveSession(token: string | undefined | null): Promise<AuthSession | null> {
  if (!token || token.length > 512) return null;

  const session = await prisma.session.findUnique({
    where: { tokenHash: hashSessionToken(token) },
    include: { user: { include: { department: true } } },
  });

  if (!session) return null;
  if (session.revokedAt) return null;
  if (session.expiresAt.getTime() <= Date.now()) return null;
  if (!session.user.active) return null;
  if (!departmentMatchesRole(session.user.role, session.user.department)) return null;

  if (Date.now() - session.lastSeenAt.getTime() > LAST_SEEN_REFRESH_MS) {
    // Bookkeeping only: never fail the request because the touch was rejected.
    void prisma.session
      .updateMany({ where: { id: session.id, revokedAt: null }, data: { lastSeenAt: new Date() } })
      .catch(() => undefined);
  }

  return {
    sessionId: session.id,
    expiresAt: session.expiresAt,
    user: toAuthUser(session.user),
  };
}

export async function requireAuth(request: FastifyRequest, reply: FastifyReply): Promise<AuthSession> {
  const token = request.cookies[SESSION_COOKIE_NAME];
  if (!token) throw unauthorized();
  const session = await resolveSession(token);
  if (!session) {
    clearSessionCookie(reply);
    throw unauthorized();
  }
  return session;
}
