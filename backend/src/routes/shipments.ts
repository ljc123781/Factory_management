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
 * Shipping (R11 M).
 *
 * The administrator triggers shipment (PACKING -> SHIPPING); only then may a
 * logistics user record a shipment. The quantity is capped by BOTH:
 *   packed - shipped      (cannot ship what was not packed)
 *   ordered - shipped     (cannot ship more than the customer ordered)
 * The order row is locked inside the transaction, so concurrent different keys
 * cannot both consume the same remaining quantity.
 */

const uuidSchema = z.string().uuid('ID 不合法');

const createShipmentSchema = z
  .object({
    quantity: z
      .number()
      .int('发货数量必须为整数')
      .positive('发货数量必须大于 0')
      .max(1_000_000_000),
    remark: z.string().trim().max(500, '备注最多 500 个字符').nullable().optional(),
  })
  .strict();

const IDEMPOTENCY_SCOPE = 'shipment-record';

const shipmentInclude = {
  items: true,
  inspections: { select: { passedQuantity: true } },
  packingRecords: { select: { quantity: true } },
  shipments: {
    include: { shippedBy: { select: { id: true, name: true } } },
    orderBy: { shippedAt: 'asc' as const },
  },
} as const;

type DbClient = Prisma.TransactionClient | typeof prisma;
type ShipmentOrder = NonNullable<Awaited<ReturnType<typeof loadOrder>>>;

async function loadOrder(tx: DbClient, id: string) {
  return tx.order.findUnique({ where: { id }, include: shipmentInclude });
}

function session(request: FastifyRequest): AuthSession {
  if (!request.auth) throw new AppError('UNAUTHENTICATED', 401, '请先登录');
  return request.auth;
}

function idempotencyKey(request: FastifyRequest): string {
  const raw = request.headers['idempotency-key'];
  const value = Array.isArray(raw) ? raw[0] : raw;
  if (!value) {
    throw badRequest('IDEMPOTENCY_KEY_REQUIRED', '发货登记必须携带 Idempotency-Key 请求头');
  }
  return value;
}

function totals(order: ShipmentOrder) {
  const packedQuantity = order.packingRecords.reduce((sum, row) => sum + row.quantity, 0);
  const shippedQuantity = order.shipments.reduce((sum, row) => sum + row.quantity, 0);
  const orderedQuantity = order.items.reduce((sum, row) => sum + row.quantity, 0);
  const remainingPacked = Math.max(0, packedQuantity - shippedQuantity);
  const remainingOrdered = Math.max(0, orderedQuantity - shippedQuantity);
  return {
    orderedQuantity,
    packedQuantity,
    shippedQuantity,
    remainingPacked,
    remainingOrdered,
    availableQuantity: Math.min(remainingPacked, remainingOrdered),
    remainingQuantity: Math.min(remainingPacked, remainingOrdered),
  };
}

function serializeSummary(order: ShipmentOrder) {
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
      packedQuantity: sum.packedQuantity,
      shippedQuantity: sum.shippedQuantity,
      remainingToShip: sum.availableQuantity,
    })),
    orderedQuantity: sum.orderedQuantity,
    packedQuantity: sum.packedQuantity,
    shippedQuantity: sum.shippedQuantity,
    remainingPacked: sum.remainingPacked,
    remainingOrdered: sum.remainingOrdered,
    remainingQuantity: sum.availableQuantity,
    records: order.shipments.map((record) => ({
      id: record.id,
      quantity: record.quantity,
      remark: record.remark,
      shippedAt: record.shippedAt.toISOString(),
      shippedBy: record.shippedBy,
    })),
  };
}

export const shipmentRoutes: FastifyPluginAsync = async (app) => {
  app.addHook('preHandler', authenticate);

  app.post(
    '/api/v1/orders/:id/trigger-shipment',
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
        if (order.status === 'SHIPPING') {
          throw conflict('SHIPMENT_ALREADY_TRIGGERED', '发货任务已触发');
        }
        if (order.status === 'COMPLETED') {
          throw conflict('ORDER_ALREADY_COMPLETED', '订单已完成，不能再次触发发货');
        }
        if (order.status !== 'PACKING') {
          throw conflict('ORDER_NOT_SHIPPABLE', '订单尚未完成包装，不能触发发货');
        }
        const sum = totals(order);
        if (sum.packedQuantity <= 0) {
          throw conflict('NOTHING_TO_SHIP', '没有已包装数量可发货');
        }
        if (sum.remainingOrdered <= 0) {
          throw conflict('ORDER_ALREADY_COMPLETED', '订单应交数量已全部发完');
        }

        assertTransition(order.status, 'SHIPPING');
        await tx.order.update({ where: { id }, data: { status: 'SHIPPING' } });
        await writeAudit(tx, {
          actorId: actor.id,
          action: 'shipment.trigger',
          resourceType: 'Order',
          resourceId: id,
          requestId: request.id,
          result: 'SUCCESS',
          before: { status: order.status, ...sum },
          after: { status: 'SHIPPING', ...sum },
          ip: request.ip,
        });

        await recordOrderEvent(tx, {
          orderId: order.id,
          type: ORDER_EVENT_TYPES.SHIPMENT_TRIGGERED,
          actorId: actor.id,
          actorRole: actor.role,
          resourceType: 'Order',
          resourceId: order.id,
          quantity: sum.packedQuantity,
          fromStatus: 'PACKING',
          toStatus: 'SHIPPING',
        });

        return { orderId: order.id, orderNo: order.orderNo, status: 'SHIPPING' };
      });

      return { data: result };
    },
  );

  app.get(
    '/api/v1/orders/:id/shipment-summary',
    { preHandler: [requireRole('ADMIN', 'LOGISTICS')] },
    async (request) => {
      const { id } = z.object({ id: uuidSchema }).parse(request.params);
      const order = await loadOrder(prisma, id);
      if (!order) throw notFound('订单不存在');
      return { data: serializeSummary(order) };
    },
  );

  app.get(
    '/api/v1/orders/:id/shipments',
    { preHandler: [requireRole('ADMIN', 'LOGISTICS')] },
    async (request) => {
      const { id } = z.object({ id: uuidSchema }).parse(request.params);
      const order = await loadOrder(prisma, id);
      if (!order) throw notFound('订单不存在');
      return { data: serializeSummary(order).records };
    },
  );

  app.get(
    '/api/v1/tablet/logistics/queue',
    { preHandler: [requireRole('LOGISTICS')] },
    async () => {
      const orders = await prisma.order.findMany({
        where: { status: 'SHIPPING' },
        include: shipmentInclude,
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
          orderedQuantity: summary.orderedQuantity,
          packedQuantity: summary.packedQuantity,
          shippedQuantity: summary.shippedQuantity,
          remainingQuantity: summary.remainingQuantity,
        }));
      return { data };
    },
  );

  app.post(
    '/api/v1/orders/:id/shipments',
    { preHandler: [requireRole('LOGISTICS')] },
    async (request, reply) => {
      const { id } = z.object({ id: uuidSchema }).parse(request.params);
      const body = createShipmentSchema.parse(request.body);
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
          if (order.status === 'COMPLETED') {
            throw conflict('ORDER_ALREADY_COMPLETED', '订单已完成，不能继续普通发货');
          }
          if (order.status !== 'SHIPPING') {
            throw conflict('SHIPMENT_NOT_TRIGGERED', '发货任务尚未触发');
          }
          if (order.items.length !== 1) {
            throw badRequest('MULTI_ITEM_NOT_SUPPORTED', 'M 版本仅支持单产品明细发货');
          }
          const item = order.items[0];
          if (!item) throw badRequest('EMPTY_ORDER', '订单没有产品明细');

          const sum = totals(order);
          if (body.quantity > sum.availableQuantity) {
            throw conflict(
              'SHIPMENT_EXCEEDS_REMAINING',
              '发货数量不能超过可发货剩余及应交剩余',
              {
                orderId: order.id,
                orderedQuantity: sum.orderedQuantity,
                packedQuantity: sum.packedQuantity,
                shippedQuantity: sum.shippedQuantity,
                remainingPacked: sum.remainingPacked,
                remainingOrdered: sum.remainingOrdered,
                availableQuantity: sum.availableQuantity,
                requested: body.quantity,
              },
            );
          }

          const shipment = await tx.shipment.create({
            data: {
              orderId: order.id,
              orderItemId: item.id,
              quantity: body.quantity,
              remark: body.remark ?? null,
              shippedById: actor.id,
            },
            include: { shippedBy: { select: { id: true, name: true } } },
          });

          await writeAudit(tx, {
            actorId: actor.id,
            action: 'shipment.create',
            resourceType: 'Shipment',
            resourceId: shipment.id,
            requestId: request.id,
            result: 'SUCCESS',
            before: { shippedQuantity: sum.shippedQuantity },
            after: {
              shipmentId: shipment.id,
              quantity: shipment.quantity,
              shippedQuantity: sum.shippedQuantity + shipment.quantity,
            },
            metadata: { orderId: order.id, orderNo: order.orderNo },
            ip: request.ip,
          });

          await recordOrderEvent(tx, {
            orderId: order.id,
            type: ORDER_EVENT_TYPES.SHIPMENT_RECORDED,
            actorId: actor.id,
            actorRole: actor.role,
            resourceType: 'Shipment',
            resourceId: shipment.id,
            quantity: shipment.quantity,
            metadata: { shippedQuantity: sum.shippedQuantity + shipment.quantity },
          });

          const shippedQuantity = sum.shippedQuantity + shipment.quantity;
          const orderStatus = shippedQuantity >= sum.orderedQuantity ? 'COMPLETED' : 'SHIPPING';
          if (orderStatus === 'COMPLETED') {
            assertTransition(order.status, 'COMPLETED');
            await tx.order.update({ where: { id: order.id }, data: { status: 'COMPLETED' } });
            await writeAudit(tx, {
              actorId: actor.id,
              action: 'order.complete',
              resourceType: 'Order',
              resourceId: order.id,
              requestId: request.id,
              result: 'SUCCESS',
              before: { status: order.status, shippedQuantity: sum.shippedQuantity },
              after: { status: 'COMPLETED', shippedQuantity },
              ip: request.ip,
            });

            await recordOrderEvent(tx, {
              orderId: order.id,
              type: ORDER_EVENT_TYPES.ORDER_COMPLETED,
              actorId: actor.id,
              actorRole: actor.role,
              resourceType: 'Order',
              resourceId: order.id,
              quantity: shippedQuantity,
              fromStatus: 'SHIPPING',
              toStatus: 'COMPLETED',
            });
          }

          return {
            statusCode: 201,
            body: {
              data: {
                id: shipment.id,
                orderId: order.id,
                orderNo: order.orderNo,
                quantity: shipment.quantity,
                remark: shipment.remark,
                shippedAt: shipment.shippedAt.toISOString(),
                shippedBy: shipment.shippedBy,
                orderedQuantity: sum.orderedQuantity,
                packedQuantity: sum.packedQuantity,
                shippedQuantity,
                remainingQuantity: Math.max(0, sum.orderedQuantity - shippedQuantity),
                orderStatus,
              },
            },
          };
        },
      });

      if (outcome.replayed) reply.header('idempotency-replayed', 'true');
      return reply.status(outcome.statusCode).send(outcome.body);
    },
  );
};
