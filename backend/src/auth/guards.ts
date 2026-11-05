import type { Role } from '@prisma/client';
import type { FastifyReply, FastifyRequest, preHandlerHookHandler } from 'fastify';
import { forbidden } from '../common/errors.js';
import { requireAuth, type AuthSession, type AuthUser } from './session.js';

declare module 'fastify' {
  interface FastifyRequest {
    /** Populated by `authenticate` / the guards below; always read from the DB. */
    auth: AuthSession | null;
  }
}

/**
 * Resolve the session once per request. Guards call this lazily, so a route
 * cannot accidentally accept a valid cookie as anonymous just because the
 * `authenticate` hook was forgotten in the preHandler array.
 */
async function currentSession(request: FastifyRequest, reply: FastifyReply): Promise<AuthSession> {
  if (request.auth) return request.auth;
  const session = await requireAuth(request, reply);
  request.auth = session;
  return session;
}

/** Populate `request.auth` for handlers that need the current identity. */
export const authenticate: preHandlerHookHandler = async (request, reply) => {
  await currentSession(request, reply);
};

/** Allow only the listed roles. Unauthenticated callers get 401; others 403. */
export function requireRole(...roles: Role[]): preHandlerHookHandler {
  if (roles.length === 0) throw new Error('requireRole() needs at least one role');
  return async (request, reply) => {
    const session = await currentSession(request, reply);
    if (!roles.includes(session.user.role)) throw forbidden();
  };
}

/**
 * Object-level department check: administrators may act across departments;
 * everybody else may only touch their own department. Returns 403 rather than
 * 404 so the caller learns nothing about another department's resources.
 */
export function assertDepartmentAccess(user: AuthUser, departmentId: string | null | undefined): void {
  if (user.role === 'ADMIN') return;
  if (!departmentId || !user.department || user.department.id !== departmentId) {
    throw forbidden('资源不属于当前部门');
  }
}

/**
 * Enforce the department scope of a route parameter (default `departmentId`).
 * Use it before loading a resource, or compare the loaded row's departmentId
 * with `assertDepartmentAccess` instead.
 */
export function requireDepartmentScope(param = 'departmentId'): preHandlerHookHandler {
  return async (request, reply) => {
    const session = await currentSession(request, reply);
    const params = request.params as Record<string, unknown> | undefined;
    const value = params?.[param];
    assertDepartmentAccess(session.user, typeof value === 'string' ? value : null);
  };
}

/** True when the identity may see a department's data (admin bypass included). */
export function canAccessDepartment(user: AuthUser, departmentId: string | null | undefined): boolean {
  if (user.role === 'ADMIN') return true;
  return Boolean(departmentId && user.department && user.department.id === departmentId);
}

