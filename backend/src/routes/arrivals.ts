import type { FastifyPluginAsync, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { writeAudit } from '../common/audit.js';
import { prisma } from '../common/db.js';
import { AppError, badRequest, conflict, notFound } from '../common/errors.js';
import { runIdempotent } from '../common/idempotency.js';
import { authenticate, requireRole } from '../auth/guards.js';
import type { AuthSession } from '../auth/session.js';
import { ORDER_EVENT_TYPES, recordOrderEvent } from '../orders/events.js';

/**
 * Arrival registration (R05 M).
 *
 * Logistics registers one physical arrival against a purchase line. The
 * cumulative SUM over that line can never exceed the purchased quantity. Every
 * write is claimed through the shared idempotency executor, so a retry that
 * carries the same key and the same body returns the original arrival instead
 * of adding a second row. The row lock on the purchase item serializes two
 * different keys racing for the last remaining quantity.
 */

const uuidSchema = z.string().uuid('ID 不合法');

const createArrivalSchema = z
  .object({
    quantity: z
      .number()
      .int('到货数量必须为整数')
      .positive('到货数量必须大于 0')
      .max(1_000_000_000),
    arrivedAt: z.string().datetime({ offset: true, message: '到货时间格式不正确' }).optional(),
    remark: z.string().trim().max(500, '备注最多 500 个字符').nullable().optional(),
  })
  .strict();

const IDEMPOTENCY_SCOPE = 'purchase-arrival';

function session(request: FastifyRequest): AuthSession {
  if (!request.auth) throw new AppError('UNAUTHENTICATED', 401, '请先登录');
  return request.auth;
}

function idempotencyKey(request: FastifyRequest): string {
  const raw = request.headers['idempotency-key'];
  const value = Array.isArray(raw) ? raw[0] : raw;
  if (!value) {
    throw badRequest('IDEMPOTENCY_KEY_REQUIRED', '到货登记必须携带 Idempotency-Key 请求头');
  }
  return value;
}

export const arrivalRoutes: FastifyPluginAsync = async (app) => {
  app.addHook('preHandler', authenticate);

  app.post(
    '/api/v1/purchase-items/:purchaseItemId/arrivals',
    { preHandler: [requireRole('LOGISTICS')] },
    async (request, reply) => {
      const params = z.object({ purchaseItemId: uuidSchema }).parse(request.params);
      const body = createArrivalSchema.parse(request.body);
      const actor = session(request).user;
      const key = idempotencyKey(request);

      const outcome = await runIdempotent({
        scope: IDEMPOTENCY_SCOPE,
        key,
        actorId: actor.id,
        resourceId: params.purchaseItemId,
        request: body,
        handler: async (tx) => {
          // Serialize arrivals for this line before reading the SUM.
          const locked = await tx.$queryRaw<Array<{ id: string }>>`
            SELECT "id" FROM "PurchaseItem" WHERE "id" = ${params.purchaseItemId} FOR UPDATE
          `;
          if (locked.length === 0) throw notFound('采购明细不存在');

          const item = await tx.purchaseItem.findUniqueOrThrow({
            where: { id: params.purchaseItemId },
            include: {
              purchaseOrder: {
                select: {
                  id: true,
                  purchaseNo: true,
                  status: true,
                  order: { select: { id: true, orderNo: true } },
                },
              },
            },
          });

          const aggregate = await tx.arrival.aggregate({
            where: { purchaseItemId: item.id },
            _sum: { quantity: true },
          });
          const alreadyArrived = aggregate._sum.quantity ?? 0;
          if (alreadyArrived + body.quantity > item.quantity) {
            throw conflict('ARRIVAL_EXCEEDS_PURCHASE', '累计到货数量不能超过采购数量', {
              purchaseItemId: item.id,
              purchaseQuantity: item.quantity,
              alreadyArrived,
              requested: body.quantity,
              remaining: Math.max(0, item.quantity - alreadyArrived),
            });
          }

          const arrival = await tx.arrival.create({
            data: {
              purchaseItemId: item.id,
              quantity: body.quantity,
              arrivedAt: body.arrivedAt ? new Date(body.arrivedAt) : new Date(),
              remark: body.remark ?? null,
              createdById: actor.id,
            },
            include: { createdBy: { select: { id: true, name: true, email: true } } },
          });

          const cumulativeArrived = alreadyArrived + body.quantity;
          const purchaseStatus =
            cumulativeArrived >= item.quantity ? 'ARRIVED' : 'PARTIALLY_ARRIVED';
          if (item.purchaseOrder.status !== purchaseStatus) {
            await tx.purchaseOrder.update({
              where: { id: item.purchaseOrderId },
              data: { status: purchaseStatus },
            });
          }

          const data = {
            id: arrival.id,
            purchaseItemId: item.id,
            purchaseOrderId: item.purchaseOrder.id,
            purchaseNo: item.purchaseOrder.purchaseNo,
            orderId: item.purchaseOrder.order.id,
            orderNo: item.purchaseOrder.order.orderNo,
            quantity: arrival.quantity,
            arrivedAt: arrival.arrivedAt.toISOString(),
            remark: arrival.remark,
            createdAt: arrival.createdAt.toISOString(),
            createdBy: arrival.createdBy,
            purchaseQuantity: item.quantity,
            cumulativeArrived,
            remainingQuantity: item.quantity - cumulativeArrived,
            purchaseStatus,
          };

          await writeAudit(tx, {
            actorId: actor.id,
            action: 'arrival.create',
            resourceType: 'Arrival',
            resourceId: arrival.id,
            requestId: request.id,
            result: 'SUCCESS',
            after: data,
          });

          await recordOrderEvent(tx, {
            orderId: item.purchaseOrder.order.id,
            type: ORDER_EVENT_TYPES.ARRIVAL_RECORDED,
            actorId: actor.id,
            actorRole: actor.role,
            resourceType: 'Arrival',
            resourceId: arrival.id,
            quantity: arrival.quantity,
            metadata: {
              purchaseNo: item.purchaseOrder.purchaseNo,
              cumulativeArrived: data.cumulativeArrived,
            },
          });

          return { statusCode: 201, body: { data } };
        },
      });

      if (outcome.replayed) {
        void reply.header('idempotency-replayed', 'true');
      }
      return reply.code(outcome.statusCode).send(outcome.body);
    },
  );

  app.get(
    '/api/v1/arrivals/pending',
    { preHandler: [requireRole('ADMIN', 'LOGISTICS')] },
    async () => {
      const items = await prisma.purchaseItem.findMany({
        where: {
          purchaseOrder: { status: { in: ['ORDERED', 'PARTIALLY_ARRIVED'] } },
        },
        include: {
          arrivals: { select: { quantity: true } },
          purchaseOrder: {
            select: {
              id: true,
              purchaseNo: true,
              status: true,
              supplierName: true,
              order: {
                select: {
                  id: true,
                  orderNo: true,
                  dueDate: true,
                  customerName: true,
                },
              },
            },
          },
        },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      });

      const data = items
        .map((item) => {
          const arrivedQuantity = item.arrivals.reduce((sum, row) => sum + row.quantity, 0);
          return {
            purchaseItemId: item.id,
            purchaseOrderId: item.purchaseOrder.id,
            purchaseNo: item.purchaseOrder.purchaseNo,
            purchaseStatus: item.purchaseOrder.status,
            orderId: item.purchaseOrder.order.id,
            orderNo: item.purchaseOrder.order.orderNo,
            customerName: item.purchaseOrder.order.customerName,
            dueDate: item.purchaseOrder.order.dueDate.toISOString(),
            supplierName: item.purchaseOrder.supplierName,
            partCode: item.partCode,
            partName: item.partName,
            partSpec: item.partSpec,
            partUnit: item.partUnit,
            purchaseQuantity: item.quantity,
            arrivedQuantity,
            remainingQuantity: item.quantity - arrivedQuantity,
          };
        })
        .filter((item) => item.remainingQuantity > 0);

      return { data };
    },
  );

  app.get(
    '/api/v1/arrivals/by-key/:key',
    { preHandler: [requireRole('ADMIN', 'LOGISTICS')] },
    async (request, reply) => {
      const params = z.object({ key: z.string().min(1).max(200) }).parse(request.params);
      const actor = session(request).user;
      const record = await prisma.idempotencyRecord.findUnique({
        where: { scope_key: { scope: IDEMPOTENCY_SCOPE, key: params.key } },
      });

      if (
        !record ||
        record.expiresAt.getTime() < Date.now() ||
        (record.actorId && record.actorId !== actor.id && actor.role !== 'ADMIN')
      ) {
        throw notFound('没有找到该幂等键对应的到货请求');
      }

      const body = record.responseBody as { data?: unknown } | null;
      const payload = {
        key: record.key,
        status: record.status,
        responseStatus: record.responseStatus,
        resourceId: record.resourceId,
        arrival: body?.data ?? null,
        createdAt: record.createdAt.toISOString(),
        updatedAt: record.updatedAt.toISOString(),
      };

      if (record.status === 'IN_PROGRESS') {
        return reply.code(202).send({ data: payload });
      }
      return { data: payload };
    },
  );

  app.get(
    '/api/v1/purchase-items/:purchaseItemId/arrivals',
    { preHandler: [requireRole('ADMIN', 'LOGISTICS')] },
    async (request) => {
      const params = z.object({ purchaseItemId: uuidSchema }).parse(request.params);
      const item = await prisma.purchaseItem.findUnique({
        where: { id: params.purchaseItemId },
        include: {
          purchaseOrder: { select: { id: true, purchaseNo: true } },
          arrivals: {
            orderBy: [{ arrivedAt: 'asc' }, { createdAt: 'asc' }],
            include: { createdBy: { select: { id: true, name: true, email: true } } },
          },
        },
      });
      if (!item) throw notFound('采购明细不存在');

      const arrivedQuantity = item.arrivals.reduce((sum, row) => sum + row.quantity, 0);
      return {
        data: {
          purchaseItemId: item.id,
          purchaseOrderId: item.purchaseOrder.id,
          purchaseNo: item.purchaseOrder.purchaseNo,
          purchaseQuantity: item.quantity,
          arrivedQuantity,
          remainingQuantity: item.quantity - arrivedQuantity,
          arrivals: item.arrivals.map((row) => ({
            id: row.id,
            quantity: row.quantity,
            arrivedAt: row.arrivedAt.toISOString(),
            remark: row.remark,
            createdBy: row.createdBy,
            createdAt: row.createdAt.toISOString(),
          })),
        },
      };
    },
  );
};
