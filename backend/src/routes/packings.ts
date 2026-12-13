import type { FastifyPluginAsync, FastifyRequest } from 'fastify';
import { Prisma } from '@prisma/client';
import { z } from 'zod';
import { writeAudit } from '../common/audit.js';
import { prisma } from '../common/db.js';
import { AppError, badRequest, conflict, notFound } from '../common/errors.js';
import { runIdempotent } from '../common/idempotency.js';
import { authenticate, requireRole } from '../auth/guards.js';
import type { AuthSession } from '../auth/session.js';
import { ORDER_EVENT_TYPES, recordOrderEvent } from '../orders/events.js';
import { assertTransition } from '../orders/state.js';

/**
 * Packing (R10 M).
 *
 * The administrator first dispatches packing; only then may a packaging user
 * consume the quantity the administrator previously released (inspection PASS).
 * The cumulative gate is sum(packing) <= sum(inspection.passedQuantity). The
 * order row is locked inside the transaction so two different keys cannot both
 * pass the remaining-quantity check.
 */

const uuidSchema = z.string().uuid('ID 不合法');

const createPackingSchema = z
  .object({
    quantity: z
      .number()
      .int('包装数量必须为整数')
      .positive('包装数量必须大于 0')
      .max(1_000_000_000),
    remark: z.string().trim().max(500, '备注最多 500 个字符').nullable().optional(),
  })
  .strict();

const IDEMPOTENCY_SCOPE = 'packing-record';

const packingInclude = {
  items: true,
  inspections: { select: { passedQuantity: true, status: true } },
  packingRecords: {
    include: { packedBy: { select: { id: true, name: true } } },
    orderBy: { packedAt: 'asc' as const },
  },
} as const;

type DbClient = Prisma.TransactionClient | typeof prisma;
type PackingOrder = NonNullable<Awaited<ReturnType<typeof loadOrder>>>;

async function loadOrder(tx: DbClient, id: string) {
  return tx.order.findUnique({
    where: { id },
    include: packingInclude,
  });
}

function session(request: FastifyRequest): AuthSession {
  if (!request.auth) throw new AppError('UNAUTHENTICATED', 401, '请先登录');
  return request.auth;
}

function idempotencyKey(request: FastifyRequest): string {
  const raw = request.headers['idempotency-key'];
  const value = Array.isArray(raw) ? raw[0] : raw;
  if (!value) {
    throw badRequest('IDEMPOTENCY_KEY_REQUIRED', '包装登记必须携带 Idempotency-Key 请求头');
  }
  return value;
}

function totals(order: PackingOrder) {
  const passedQuantity = order.inspections.reduce((sum, row) => sum + row.passedQuantity, 0);
  const packedQuantity = order.packingRecords.reduce((sum, row) => sum + row.quantity, 0);
  return {
    passedQuantity,
    packedQuantity,
    remainingQuantity: Math.max(0, passedQuantity - packedQuantity),
  };
}

function serializeSummary(order: PackingOrder) {
  const sum = totals(order);
  return {
    orderId: order.id,
    orderNo: order.orderNo,
    status: order.status,
    customerName: order.customerName,
    dueDate: order.dueDate.toISOString(),
    items: order.items.map((item) => ({
      orderItemId: item.id,
      productCode: item.productCode,
      productName: item.productName,
      productSpec: item.productSpec,
      orderedQuantity: item.quantity,
      passedQuantity: sum.passedQuantity,
      packedQuantity: sum.packedQuantity,
      remainingQuantity: sum.remainingQuantity,
    })),
    packedQuantity: sum.packedQuantity,
    passedQuantity: sum.passedQuantity,
    remainingQuantity: sum.remainingQuantity,
    records: order.packingRecords.map((record) => ({
      id: record.id,
      quantity: record.quantity,
      remark: record.remark,
      packedAt: record.packedAt.toISOString(),
      packedBy: record.packedBy,
    })),
  };
}

export const packingRoutes: FastifyPluginAsync = async (app) => {
  app.addHook('preHandler', authenticate);

  app.post(
    '/api/v1/orders/:id/dispatch-packing',
    { preHandler: [requireRole('ADMIN')] },
    async (request) => {
      const { id } = z.object({ id: uuidSchema }).parse(request.params);
      const actor = session(request).user;

      const result = await prisma.$transaction(async (tx) => {
        const locked = await tx.$queryRaw<Array<{ status: string }>>`
          SELECT "status"::text AS "status" FROM "Order" WHERE "id" = ${id} FOR UPDATE
        `;
        if (locked.length === 0) throw notFound('订单不存在');

        const order = await loadOrder(tx, id);
        if (!order) throw notFound('订单不存在');
        if (order.status === 'PACKING') {
          throw conflict('PACKING_ALREADY_DISPATCHED', '包装任务已下发');
        }
        if (order.status !== 'QC_DONE') {
          throw conflict('ORDER_NOT_PACKABLE', '订单尚未完成质检放行，不能下发包装');
        }
        const sum = totals(order);
        if (sum.passedQuantity <= 0) {
          throw conflict('NOTHING_TO_PACK', '没有已放行的合格数量可包装');
        }
        if (sum.packedQuantity > 0) {
          throw conflict('PACKING_ALREADY_DISPATCHED', '包装任务已下发');
        }

        assertTransition(order.status, 'PACKING');
        await tx.order.update({ where: { id }, data: { status: 'PACKING' } });
        await writeAudit(tx, {
          actorId: actor.id,
          action: 'packing.dispatch',
          resourceType: 'Order',
          resourceId: id,
          requestId: request.id,
          result: 'SUCCESS',
          before: { status: order.status, ...sum },
          after: { status: 'PACKING', ...sum },
          ip: request.ip,
        });

        await recordOrderEvent(tx, {
          orderId: order.id,
          type: ORDER_EVENT_TYPES.PACKING_DISPATCHED,
          actorId: actor.id,
          actorRole: actor.role,
          resourceType: 'Order',
          resourceId: order.id,
          quantity: sum.passedQuantity,
          fromStatus: 'QC_DONE',
          toStatus: 'PACKING',
        });

        return { orderId: order.id, orderNo: order.orderNo, status: 'PACKING' };
      });

      return { data: result };
    },
  );

  app.get(
    '/api/v1/orders/:id/packing-summary',
    { preHandler: [requireRole('ADMIN', 'PACKAGING')] },
    async (request) => {
      const { id } = z.object({ id: uuidSchema }).parse(request.params);
      const order = await loadOrder(prisma, id);
      if (!order) throw notFound('订单不存在');
      return { data: serializeSummary(order) };
    },
  );

  app.get(
    '/api/v1/orders/:id/packing-records',
    { preHandler: [requireRole('ADMIN', 'PACKAGING')] },
    async (request) => {
      const { id } = z.object({ id: uuidSchema }).parse(request.params);
      const order = await loadOrder(prisma, id);
      if (!order) throw notFound('订单不存在');
      return { data: serializeSummary(order).records };
    },
  );

  app.get(
    '/api/v1/tablet/packing/queue',
    { preHandler: [requireRole('PACKAGING')] },
    async () => {
      const orders = await prisma.order.findMany({
        where: { status: 'PACKING' },
        include: packingInclude,
        orderBy: [{ dueDate: 'asc' }, { createdAt: 'asc' }],
        take: 100,
      });
      const data = orders
        .map((order) => serializeSummary(order))
        .filter((summary) => summary.remainingQuantity > 0)
        .map((summary) => ({
          orderId: summary.orderId,
          orderNo: summary.orderNo,
          customerName: summary.customerName,
          dueDate: summary.dueDate,
          productCode: summary.items[0]?.productCode ?? '',
          productName: summary.items[0]?.productName ?? '',
          productSpec: summary.items[0]?.productSpec ?? '',
          orderedQuantity: summary.items[0]?.orderedQuantity ?? 0,
          passedQuantity: summary.passedQuantity,
          packedQuantity: summary.packedQuantity,
          remainingQuantity: summary.remainingQuantity,
        }));
      return { data };
    },
  );

  app.post(
    '/api/v1/orders/:id/packing-records',
    { preHandler: [requireRole('PACKAGING')] },
    async (request, reply) => {
      const { id } = z.object({ id: uuidSchema }).parse(request.params);
      const body = createPackingSchema.parse(request.body);
      const actor = session(request).user;
      const key = idempotencyKey(request);

      const outcome = await runIdempotent({
        scope: IDEMPOTENCY_SCOPE,
        key,
        actorId: actor.id,
        resourceId: id,
        request: body,
        handler: async (tx) => {
          const locked = await tx.$queryRaw<Array<{ status: string }>>`
            SELECT "status"::text AS "status" FROM "Order" WHERE "id" = ${id} FOR UPDATE
          `;
          if (locked.length === 0) throw notFound('订单不存在');

          const order = await loadOrder(tx, id);
          if (!order) throw notFound('订单不存在');
          if (order.status !== 'PACKING') {
            throw conflict('PACKING_NOT_DISPATCHED', '包装任务尚未下发');
          }
          if (order.items.length !== 1) {
            throw badRequest('MULTI_ITEM_NOT_SUPPORTED', 'M 版本仅支持单产品订单');
          }
          const item = order.items[0];
          if (!item) throw badRequest('EMPTY_ORDER', '订单没有明细');
          const sum = totals(order);
          if (body.quantity > sum.remainingQuantity) {
            throw conflict('PACKING_EXCEEDS_PASSED', '包装数量不能超过已放行未包装数量', {
              orderId: order.id,
              passedQuantity: sum.passedQuantity,
              packedQuantity: sum.packedQuantity,
              remainingQuantity: sum.remainingQuantity,
              requested: body.quantity,
            });
          }

          const record = await tx.packingRecord.create({
            data: {
              orderId: order.id,
              orderItemId: item.id,
              quantity: body.quantity,
              remark: body.remark ?? null,
              packedById: actor.id,
            },
            include: { packedBy: { select: { id: true, name: true } } },
          });
          const packedQuantity = sum.packedQuantity + body.quantity;
          await writeAudit(tx, {
            actorId: actor.id,
            action: 'packing.create',
            resourceType: 'PackingRecord',
            resourceId: record.id,
            requestId: request.id,
            result: 'SUCCESS',
            before: sum,
            after: { ...sum, packedQuantity, remainingQuantity: Math.max(0, sum.passedQuantity - packedQuantity) },
            metadata: { orderId: order.id, orderNo: order.orderNo },
            ip: request.ip,
          });

          await recordOrderEvent(tx, {
            orderId: order.id,
            type: ORDER_EVENT_TYPES.PACKING_RECORDED,
            actorId: actor.id,
            actorRole: actor.role,
            resourceType: 'PackingRecord',
            resourceId: record.id,
            quantity: record.quantity,
            metadata: { packedQuantity, remainingQuantity: Math.max(0, sum.passedQuantity - packedQuantity) },
          });

          return {
            statusCode: 201,
            body: {
              data: {
                id: record.id,
                orderId: order.id,
                orderNo: order.orderNo,
                quantity: record.quantity,
                remark: record.remark,
                packedAt: record.packedAt.toISOString(),
                packedBy: record.packedBy,
                passedQuantity: sum.passedQuantity,
                packedQuantity,
                remainingQuantity: Math.max(0, sum.passedQuantity - packedQuantity),
                orderStatus: order.status,
              },
            },
          };
        },
      });

      return reply
        .code(outcome.statusCode)
        .header('idempotency-replayed', String(outcome.replayed))
        .send(outcome.body);
    },
  );
};
