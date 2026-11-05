import { Prisma } from '@prisma/client';
import { canonicalize } from './json.js';

const SENSITIVE_KEY = /(pass(word)?|secret|token|authorization|cookie|session|salt|credential|api[-_]?key)/i;
const MAX_DEPTH = 8;
const MAX_ARRAY_ITEMS = 100;
const MAX_STRING_LENGTH = 2_000;

export interface AuditEntry {
  actorId?: string | null;
  action: string;
  resourceType: string;
  resourceId?: string | null;
  requestId?: string | null;
  result: 'SUCCESS' | 'FAILURE';
  before?: unknown;
  after?: unknown;
  metadata?: unknown;
  ip?: string | null;
}

/** The subset of Prisma used here; both PrismaClient and TransactionClient fit. */
export interface AuditDb {
  auditLog: {
    create(args: { data: Prisma.AuditLogUncheckedCreateInput }): Promise<unknown>;
  };
}

/**
 * Recursively remove secrets and bound the snapshot size before persisting.
 * The audit log is append-only, so redaction must happen on the way in.
 */
export function redact(value: unknown, depth = 0, seen = new WeakSet<object>()): unknown {
  if (value === null || value === undefined) return null;

  switch (typeof value) {
    case 'string':
      return value.length > MAX_STRING_LENGTH ? `${value.slice(0, MAX_STRING_LENGTH)}…[truncated]` : value;
    case 'number':
      return Number.isFinite(value) ? value : null;
    case 'boolean':
      return value;
    case 'bigint':
      return value.toString();
    case 'function':
    case 'symbol':
      return '[UNSERIALIZABLE]';
    case 'object':
      break;
    default:
      return String(value);
  }

  if (value instanceof Date) return value.toISOString();
  if (depth >= MAX_DEPTH) return '[MAX_DEPTH]';
  if (seen.has(value)) return '[CIRCULAR]';
  seen.add(value);

  let result: unknown;
  if (Array.isArray(value)) {
    const items = value.slice(0, MAX_ARRAY_ITEMS).map((item) => redact(item, depth + 1, seen));
    if (value.length > MAX_ARRAY_ITEMS) items.push(`[+${value.length - MAX_ARRAY_ITEMS} more]`);
    result = items;
  } else {
    const output: Record<string, unknown> = {};
    for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
      output[key] = SENSITIVE_KEY.test(key) ? '[REDACTED]' : redact(child, depth + 1, seen);
    }
    result = output;
  }

  seen.delete(value);
  return result;
}

function jsonValue(value: unknown): Prisma.InputJsonValue | typeof Prisma.JsonNull {
  if (value === undefined) return Prisma.JsonNull;
  const redacted = redact(value);
  // Canonicalize to prove the snapshot is storable before the insert.
  canonicalize(redacted);
  return redacted as Prisma.InputJsonValue;
}

/** Append an audit row; pass the business transaction so both commit together. */
export async function writeAudit(db: AuditDb, entry: AuditEntry): Promise<void> {
  if (!entry.action || !entry.resourceType) {
    throw new Error('audit entry requires action and resourceType');
  }

  await db.auditLog.create({
    data: {
      actorId: entry.actorId ?? null,
      action: entry.action,
      resourceType: entry.resourceType,
      resourceId: entry.resourceId ?? null,
      requestId: entry.requestId ?? null,
      result: entry.result,
      before: jsonValue(entry.before),
      after: jsonValue(entry.after),
      metadata: jsonValue(entry.metadata),
      ip: entry.ip ?? null,
    },
  });
}
