import { createHash, randomUUID } from 'node:crypto';
import type { FastifyPluginAsync, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { writeAudit } from '../common/audit.js';
import { prisma } from '../common/db.js';
import { AppError, badRequest, conflict, notFound } from '../common/errors.js';
import { runIdempotent } from '../common/idempotency.js';
import { authenticate, requireRole } from '../auth/guards.js';
import type { AuthSession } from '../auth/session.js';

/**
 * Manual inventory (R13/R14 M).
 *
 * Stock is changed only by an explicit administrator adjustment. Arrivals,
 * production, packing and shipping deliberately do not touch these tables.
 * Every adjustment writes the current row, an append-only ledger row and an
 * audit row in the same transaction. The quantity arithmetic uses a single
 * conditional SQL statement so concurrent adjustments cannot both pass the
 * non-negative check.
 */

const uuidSchema = z.string().uuid('ID 不合法');
const reasonSchema = z.string().trim().min(1, '原因不能为空').max(200, '原因最多 200 个字符');
const deltaSchema = z
  .number()
  .int('调整数量必须为整数')
  .refine((value) => value !== 0, '调整数量不能为 0')
  .refine((value) => Math.abs(value) <= 1_000_000_000, '调整数量过大');
const productKeySchema = z
  .string()
  .trim()
  .regex(/^[A-Za-z0-9][A-Za-z0-9._:-]{0,119}$/, '产品标识只能包含字母、数字、点、下划线、冒号或短横线');

const listQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
  search: z.string().trim().max(100).optional(),
});

const partAdjustSchema = z
  .object({
    partId: uuidSchema,
    delta: deltaSchema,
    reason: reasonSchema,
  })
  .strict();

const productAdjustSchema = z
  .object({
    productKey: productKeySchema.optional(),
    productName: z.string().trim().min(1, '产品名称不能为空').max(120).optional(),
    productSpec: z.string().trim().max(120).optional(),
    sourceOrderId: uuidSchema.nullable().optional(),
    delta: deltaSchema,
    reason: reasonSchema,
  })
  .strict()
  .refine((value) => Boolean(value.productKey || value.productName), {
    message: '新成品库存必须提供产品名称或产品标识',
    path: ['productName'],
  });

const logQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
});

const PART_SCOPE = 'inventory-part-adjust';
const PRODUCT_SCOPE = 'inventory-product-adjust';

interface StockRow {
  id: string;
  before: number;
  after: number;
  version: number;
  productKey?: string;
  productName?: string;
  productSpec?: string;
  sourceOrderId?: string | null;
}

interface InventoryLogRow {
  id: string;
  before: number;
  delta: number;
  after: number;
  reason: string;
  sourceOrderId: string | null;
  idempotencyKey: string | null;
  createdAt: Date;
  actor: { id: string; name: string; email: string };
}

function session(request: FastifyRequest): AuthSession {
  if (!request.auth) throw new AppError('UNAUTHENTICATED', 401, '请先登录');
  return request.auth;
}

function idempotencyKey(request: FastifyRequest): string {
  const raw = request.headers['idempotency-key'];
  const value = Array.isArray(raw) ? raw[0] : raw;
  if (!value) throw badRequest('IDEMPOTENCY_KEY_REQUIRED', '库存调整必须携带 Idempotency-Key 请求头');
  return value;
}

function normalize(value: string): string {
  return value.trim().replace(/\s+/g, ' ');
}

/** Stable identity for a product created without an explicit key. */
function deriveProductKey(name: string, spec: string): string {
  const digest = createHash('sha256').update(`${normalize(name)}\u0000${normalize(spec)}`).digest('hex');
  return `AUTO-${digest.slice(0, 24).toUpperCase()}`;
}

function pagination(query: { page: number; pageSize: number }, total: number) {
  return {
    page: query.page,
    pageSize: query.pageSize,
    total,
    totalPages: Math.ceil(total / query.pageSize),
  };
}

function serializeLog(row: InventoryLogRow) {
  return {
    id: row.id,
    before: row.before,
    delta: row.delta,
    after: row.after,
    reason: row.reason,
    sourceOrderId: row.sourceOrderId,
    idempotencyKey: row.idempotencyKey,
    createdAt: row.createdAt.toISOString(),
    actor: row.actor,
  };
}

export const inventoryRoutes: FastifyPluginAsync = async (app) => {
  app.addHook('preHandler', authenticate);

  app.get('/api/v1/inventory/parts', { preHandler: [requireRole('ADMIN')] }, async (request) => {
    const query = listQuerySchema.parse(request.query);
    const where = {
      active: true,
      deletedAt: null,
      ...(query.search
        ? {
            OR: [
              { name: { contains: query.search, mode: 'insensitive' as const } },
              { spec: { contains: query.search, mode: 'insensitive' as const } },
              { code: { contains: query.search, mode: 'insensitive' as const } },
            ],
          }
        : {}),
    };

    const [total, rows] = await Promise.all([
      prisma.part.count({ where }),
      prisma.part.findMany({
        where,
        include: { inventory: true },
        orderBy: [{ name: 'asc' }, { code: 'asc' }],
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
      }),
    ]);

    return {
      data: rows.map((part) => ({
        inventoryId: part.inventory?.id ?? null,
        partId: part.id,
        partCode: part.code,
        partName: part.name,
        partSpec: part.spec,
        unit: part.unit,
        quantity: part.inventory?.quantity ?? 0,
        version: part.inventory?.version ?? 0,
        updatedAt: part.inventory?.updatedAt.toISOString() ?? null,
      })),
      pagination: pagination(query, total),
    };
  });

  app.get('/api/v1/inventory/products', { preHandler: [requireRole('ADMIN')] }, async (request) => {
    const query = listQuerySchema.parse(request.query);
    const where = query.search
      ? {
          OR: [
            { productName: { contains: query.search, mode: 'insensitive' as const } },
            { productSpec: { contains: query.search, mode: 'insensitive' as const } },
            { productKey: { contains: query.search, mode: 'insensitive' as const } },
          ],
        }
      : {};

    const [total, rows] = await Promise.all([
      prisma.productInventory.count({ where }),
      prisma.productInventory.findMany({
        where,
        include: { sourceOrder: { select: { id: true, orderNo: true } } },
        orderBy: [{ updatedAt: 'desc' }, { productKey: 'asc' }],
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
      }),
    ]);

    return {
      data: rows.map((row) => ({
        inventoryId: row.id,
        productKey: row.productKey,
        productName: row.productName,
        productSpec: row.productSpec,
        quantity: row.quantity,
        version: row.version,
        sourceOrder: row.sourceOrder,
        updatedAt: row.updatedAt.toISOString(),
      })),
      pagination: pagination(query, total),
    };
  });

  app.get('/api/v1/inventory/parts/:id/logs', { preHandler: [requireRole('ADMIN')] }, async (request) => {
    const { id } = z.object({ id: uuidSchema }).parse(request.params);
    const query = logQuerySchema.parse(request.query);
    const inventory = await prisma.partInventory.findUnique({ where: { id } });
    if (!inventory) throw notFound('配件库存不存在');

    const [total, rows] = await Promise.all([
      prisma.inventoryLog.count({ where: { partInventoryId: id } }),
      prisma.inventoryLog.findMany({
        where: { partInventoryId: id },
        include: { actor: { select: { id: true, name: true, email: true } } },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
      }),
    ]);
    return { data: rows.map(serializeLog), pagination: pagination(query, total) };
  });

  app.get('/api/v1/inventory/products/:id/logs', { preHandler: [requireRole('ADMIN')] }, async (request) => {
    const { id } = z.object({ id: uuidSchema }).parse(request.params);
    const query = logQuerySchema.parse(request.query);
    const inventory = await prisma.productInventory.findUnique({ where: { id } });
    if (!inventory) throw notFound('成品库存不存在');

    const [total, rows] = await Promise.all([
      prisma.inventoryLog.count({ where: { productInventoryId: id } }),
      prisma.inventoryLog.findMany({
        where: { productInventoryId: id },
        include: { actor: { select: { id: true, name: true, email: true } } },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
      }),
    ]);
    return { data: rows.map(serializeLog), pagination: pagination(query, total) };
  });

  app.post('/api/v1/inventory/parts/adjust', { preHandler: [requireRole('ADMIN')] }, async (request, reply) => {
    const body = partAdjustSchema.parse(request.body);
    const actor = session(request).user;
    const key = idempotencyKey(request);
    const reason = normalize(body.reason);

    const outcome = await runIdempotent({
      scope: PART_SCOPE,
      key,
      actorId: actor.id,
      resourceId: body.partId,
      request: { partId: body.partId, delta: body.delta, reason },
      handler: async (tx) => {
        const part = await tx.part.findFirst({
          where: { id: body.partId, active: true, deletedAt: null },
          select: { id: true, name: true, spec: true },
        });
        if (!part) throw notFound('配件不存在或已停用');

        const existing = await tx.partInventory.findUnique({ where: { partId: part.id }, select: { id: true } });
        if (!existing && body.delta < 0) {
          throw conflict('STOCK_NOT_FOUND', '该配件尚无库存记录，不能执行负向调整');
        }

        // Existing rows use a conditional UPDATE. A negative INSERT candidate
        // would be checked against the non-negative constraint before the
        // ON CONFLICT branch, so inserts are reserved for first-time positive
        // stock only.
        const updated = await tx.$queryRaw<StockRow[]>`
          UPDATE "PartInventory"
          SET "quantity" = "quantity" + ${body.delta},
              "version" = "version" + 1,
              "updatedAt" = now()
          WHERE "partId" = ${part.id}
            AND "quantity" + ${body.delta} >= 0
          RETURNING "id",
                    ("quantity" - ${body.delta}::int)::int AS "before",
                    "quantity"::int AS "after",
                    "version"
        `;
        let stock = updated[0];
        if (!stock) {
          if (existing) throw conflict('STOCK_INSUFFICIENT', '库存不足，调整后数量不能为负数');
          if (body.delta < 0) throw conflict('STOCK_NOT_FOUND', '该配件尚无库存记录，不能执行负向调整');
          const inserted = await tx.$queryRaw<StockRow[]>`
            INSERT INTO "PartInventory" ("id", "partId", "quantity", "version", "createdAt", "updatedAt")
            VALUES (${randomUUID()}, ${part.id}, ${body.delta}, 1, now(), now())
            ON CONFLICT ("partId") DO UPDATE
            SET "quantity" = "PartInventory"."quantity" + ${body.delta},
                "version" = "PartInventory"."version" + 1,
                "updatedAt" = now()
            WHERE "PartInventory"."quantity" + ${body.delta} >= 0
            RETURNING "id",
                      ("quantity" - ${body.delta}::int)::int AS "before",
                      "quantity"::int AS "after",
                      "version"
          `;
          stock = inserted[0];
        }
        if (!stock) throw conflict('STOCK_INSUFFICIENT', '库存不足，调整后数量不能为负数');

        const log = await tx.inventoryLog.create({
          data: {
            kind: 'PART',
            partInventoryId: stock.id,
            partId: part.id,
            productName: part.name,
            productSpec: part.spec,
            before: stock.before,
            delta: body.delta,
            after: stock.after,
            reason,
            actorId: actor.id,
            actorRole: actor.role,
            idempotencyKey: key,
          },
        });

        await writeAudit(tx, {
          actorId: actor.id,
          action: 'inventory.part.adjust',
          resourceType: 'PartInventory',
          resourceId: stock.id,
          result: 'SUCCESS',
          before: { quantity: stock.before, version: stock.version - 1 },
          after: { quantity: stock.after, version: stock.version },
          metadata: { partId: part.id, delta: body.delta, reason, logId: log.id, idempotencyKey: key },
        });

        return {
          statusCode: 200,
          body: {
            data: {
              inventoryId: stock.id,
              partId: part.id,
              before: stock.before,
              delta: body.delta,
              after: stock.after,
              logId: log.id,
            },
            requestId: request.id,
          },
        };
      },
    });

    return reply.code(outcome.statusCode).send(outcome.body);
  });

  app.post('/api/v1/inventory/products/adjust', { preHandler: [requireRole('ADMIN')] }, async (request, reply) => {
    const body = productAdjustSchema.parse(request.body);
    const actor = session(request).user;
    const key = idempotencyKey(request);
    const reason = normalize(body.reason);
    const explicitKey = body.productKey?.trim();
    const productName = body.productName ? normalize(body.productName) : undefined;
    const productSpec = body.productSpec ? normalize(body.productSpec) : '';
    const productKey = explicitKey ?? deriveProductKey(productName ?? '', productSpec);

    const outcome = await runIdempotent({
      scope: PRODUCT_SCOPE,
      key,
      actorId: actor.id,
      resourceId: productKey,
      request: {
        productKey,
        productName: productName ?? null,
        productSpec,
        sourceOrderId: body.sourceOrderId ?? null,
        delta: body.delta,
        reason,
      },
      handler: async (tx) => {
        if (body.sourceOrderId) {
          const order = await tx.order.findUnique({ where: { id: body.sourceOrderId }, select: { id: true } });
          if (!order) throw badRequest('SOURCE_ORDER_NOT_FOUND', '来源订单不存在');
        }

        const existing = await tx.productInventory.findUnique({
          where: { productKey },
          select: { id: true },
        });
        if (!existing && body.delta < 0) {
          throw conflict('STOCK_NOT_FOUND', '该成品尚无库存记录，不能执行负向调整');
        }

        const updated = await tx.$queryRaw<StockRow[]>`
          UPDATE "ProductInventory"
          SET "quantity" = "quantity" + ${body.delta},
              "version" = "version" + 1,
              "updatedAt" = now()
          WHERE "productKey" = ${productKey}
            AND "quantity" + ${body.delta} >= 0
          RETURNING "id", "productKey", "productName", "productSpec", "sourceOrderId",
                    ("quantity" - ${body.delta}::int)::int AS "before",
                    "quantity"::int AS "after",
                    "version"
        `;
        let stock = updated[0];
        if (!stock) {
          if (existing) throw conflict('STOCK_INSUFFICIENT', '库存不足，调整后数量不能为负数');
          if (body.delta < 0) throw conflict('STOCK_NOT_FOUND', '该成品尚无库存记录，不能执行负向调整');
          const inserted = await tx.$queryRaw<StockRow[]>`
            INSERT INTO "ProductInventory"
              ("id", "productKey", "productName", "productSpec", "sourceOrderId", "quantity", "version", "createdAt", "updatedAt")
            VALUES
              (${randomUUID()}, ${productKey}, ${productName ?? productKey}, ${productSpec},
               ${body.sourceOrderId ?? null}, ${body.delta}, 1, now(), now())
            ON CONFLICT ("productKey") DO UPDATE
            SET "quantity" = "ProductInventory"."quantity" + ${body.delta},
                "version" = "ProductInventory"."version" + 1,
                "updatedAt" = now()
            WHERE "ProductInventory"."quantity" + ${body.delta} >= 0
            RETURNING "id", "productKey", "productName", "productSpec", "sourceOrderId",
                      ("quantity" - ${body.delta}::int)::int AS "before",
                      "quantity"::int AS "after",
                      "version"
          `;
          stock = inserted[0];
        }
        if (!stock) throw conflict('STOCK_INSUFFICIENT', '库存不足，调整后数量不能为负数');

        const log = await tx.inventoryLog.create({
          data: {
            kind: 'PRODUCT',
            productInventoryId: stock.id,
            productKey: stock.productKey ?? productKey,
            productName: stock.productName ?? productName ?? productKey,
            productSpec: stock.productSpec ?? productSpec,
            sourceOrderId: stock.sourceOrderId ?? body.sourceOrderId ?? null,
            before: stock.before,
            delta: body.delta,
            after: stock.after,
            reason,
            actorId: actor.id,
            actorRole: actor.role,
            idempotencyKey: key,
          },
        });

        await writeAudit(tx, {
          actorId: actor.id,
          action: 'inventory.product.adjust',
          resourceType: 'ProductInventory',
          resourceId: stock.id,
          result: 'SUCCESS',
          before: { quantity: stock.before, version: stock.version - 1 },
          after: { quantity: stock.after, version: stock.version },
          metadata: { productKey, delta: body.delta, reason, logId: log.id, idempotencyKey: key },
        });

        return {
          statusCode: 200,
          body: {
            data: {
              inventoryId: stock.id,
              productKey,
              before: stock.before,
              delta: body.delta,
              after: stock.after,
              logId: log.id,
            },
            requestId: request.id,
          },
        };
      },
    });

    return reply.code(outcome.statusCode).send(outcome.body);
  });
};
