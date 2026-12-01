import { randomUUID } from 'node:crypto';
import { Prisma, type PrismaClient } from '@prisma/client';
import { config } from '../config.js';
import { conflict } from './errors.js';
import { canonicalize, hashPayload } from './json.js';
import { prisma } from './db.js';

export const IDEMPOTENCY_STATUS = {
  IN_PROGRESS: 'IN_PROGRESS',
  COMPLETED: 'COMPLETED',
} as const;

const KEY_PATTERN = /^[\x21-\x7E]{1,200}$/;
const SCOPE_PATTERN = /^[A-Za-z0-9_.:/-]{1,120}$/;

export interface IdempotentResult<T = unknown> {
  statusCode: number;
  body: T;
}

export interface IdempotentOutcome<T = unknown> extends IdempotentResult<T> {
  /** True when the stored response was returned instead of running the handler. */
  replayed: boolean;
}

export interface RunIdempotentOptions<T = unknown> {
  /** Stable operation name, e.g. "purchase-arrival" or "POST /orders". */
  scope: string;
  /** Client supplied Idempotency-Key header value. */
  key: string;
  actorId?: string | null;
  /** Resource the operation targets; part of the request hash. */
  resourceId?: string | null;
  /** Request payload (body plus path params that matter); hashed canonically. */
  request: unknown;
  ttlHours?: number;
  /** Runs inside the same transaction that owns the idempotency claim. */
  handler: (tx: Prisma.TransactionClient) => Promise<IdempotentResult<T>>;
  /** Tests may inject a client; production uses the shared one. */
  db?: PrismaClient;
}

/** Validate the client supplied key; visible ASCII only, 1-200 chars. */
export function normalizeIdempotencyKey(raw: string): string {
  if (typeof raw !== 'string') {
    throw conflict('INVALID_IDEMPOTENCY_KEY', '缺少有效的幂等键');
  }
  const key = raw.trim();
  if (!KEY_PATTERN.test(key)) {
    throw conflict('INVALID_IDEMPOTENCY_KEY', '幂等键必须为 1–200 个可见 ASCII 字符（不能含空格）');
  }
  return key;
}

export function normalizeScope(raw: string): string {
  const scope = raw.trim();
  if (!SCOPE_PATTERN.test(scope)) {
    throw new Error(`invalid idempotency scope: "${raw}"`);
  }
  return scope;
}

/**
 * Hash the canonical request. The key itself is intentionally excluded: the
 * unique (scope, key) row identifies the attempt, while this hash detects a
 * different body being sent under the same key.
 */
export function hashIdempotentRequest(input: {
  scope: string;
  resourceId?: string | null;
  body: unknown;
}): string {
  return hashPayload({
    scope: normalizeScope(input.scope),
    resourceId: input.resourceId ?? null,
    body: input.body,
  });
}

/**
 * Execute `handler` at most once per (scope, key).
 *
 * Claim the key with INSERT ... ON CONFLICT DO NOTHING inside the transaction
 * that runs the handler. A concurrent request blocks on the unique index until
 * the first transaction commits, then sees the stored response. The record is
 * rolled back together with the handler on failure, so a corrected retry can
 * reuse the same key.
 */
export async function runIdempotent<T>(options: RunIdempotentOptions<T>): Promise<IdempotentOutcome<T>> {
  const scope = normalizeScope(options.scope);
  const key = normalizeIdempotencyKey(options.key);
  const requestHash = hashIdempotentRequest({
    scope,
    resourceId: options.resourceId,
    body: options.request,
  });
  const ttlHours = options.ttlHours ?? config.idempotencyTtlHours;
  if (!Number.isFinite(ttlHours) || ttlHours <= 0) {
    throw new Error('idempotency ttlHours must be positive');
  }
  const expiresAt = new Date(Date.now() + ttlHours * 3_600_000);
  const db = options.db ?? prisma;

  return db.$transaction(
    async (tx) => {
      // Expired keys may be reused; remove this one before attempting the claim.
      await tx.$executeRaw`
        DELETE FROM "IdempotencyRecord"
        WHERE "scope" = ${scope} AND "key" = ${key} AND "expiresAt" <= now()
      `;

      const inserted = await tx.$executeRaw`
        INSERT INTO "IdempotencyRecord"
          ("id", "scope", "key", "actorId", "resourceId", "requestHash", "status",
           "responseStatus", "responseBody", "createdAt", "updatedAt", "expiresAt")
        VALUES
          (${randomUUID()}, ${scope}, ${key}, ${options.actorId ?? null}, ${options.resourceId ?? null},
           ${requestHash}, ${IDEMPOTENCY_STATUS.IN_PROGRESS}, NULL, NULL, now(), now(), ${expiresAt})
        ON CONFLICT ("scope", "key") DO NOTHING
      `;

      if (inserted === 0) {
        const existing = await tx.idempotencyRecord.findUnique({
          where: { scope_key: { scope, key } },
        });
        if (!existing) {
          // The conflicting transaction rolled back between our INSERT and SELECT.
          throw conflict('IDEMPOTENCY_RETRY', '幂等记录正在变化，请重试');
        }
        // A key belongs to the principal that claimed it. Do not replay another
        // operator's stored response, even when the request body matches.
        if (existing.actorId !== (options.actorId ?? null)) {
          throw conflict('IDEMPOTENCY_KEY_REUSED', '同一个幂等键已被其他操作人使用', { scope });
        }
        if (existing.requestHash !== requestHash) {
          throw conflict('IDEMPOTENCY_KEY_REUSED', '同一个幂等键被用于不同的请求内容', { scope });
        }
        if (existing.status !== IDEMPOTENCY_STATUS.COMPLETED || existing.responseStatus === null) {
          throw conflict('IDEMPOTENCY_IN_PROGRESS', '相同幂等键的请求正在处理中，请稍后重试', { scope });
        }
        return {
          statusCode: existing.responseStatus,
          body: existing.responseBody as T,
          replayed: true,
        };
      }

      const result = await options.handler(tx);
      // Fail here (inside the transaction) if the response cannot be stored,
      // instead of committing a business change without its idempotency record.
      canonicalize(result.body);

      await tx.idempotencyRecord.update({
        where: { scope_key: { scope, key } },
        data: {
          status: IDEMPOTENCY_STATUS.COMPLETED,
          responseStatus: result.statusCode,
          responseBody:
            result.body === undefined ? Prisma.JsonNull : (result.body as Prisma.InputJsonValue),
          updatedAt: new Date(),
          expiresAt,
        },
      });

      return { statusCode: result.statusCode, body: result.body, replayed: false };
    },
    { maxWait: 10_000, timeout: 30_000 },
  );
}
