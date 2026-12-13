import type { FastifyPluginAsync, FastifyRequest } from 'fastify';
import { Prisma } from '@prisma/client';
import { z } from 'zod';
import { writeAudit } from '../common/audit.js';
import { prisma } from '../common/db.js';
import { AppError, badRequest, conflict, forbidden, notFound } from '../common/errors.js';
import {
  MAX_LINE_QUANTITY,
  MAX_UNIT_PRICE_CENTS,
} from '../common/money.js';
import { runIdempotent } from '../common/idempotency.js';
import { authenticate, requireRole } from '../auth/guards.js';
import type { AuthSession } from '../auth/session.js';
import { COST_FIELDS, projectForRole } from '../auth/projection.js';
import { ORDER_EVENT_TYPES, recordOrderEvent } from '../orders/events.js';
import { assertTransition } from '../orders/state.js';

/**
 * Production dispatch and feedback (R07 M).
 *
 * M scope: the administrator dispatches the whole ordered line to one
 * production department after every purchase line has arrived. The department
 * reports cumulative completed quantities, which may never exceed the dispatcher
 * quantity. The process unit price is only serialized when the dispatch task's
 * `unitPriceVisible` switch is on.
 */

const uuidSchema = z.string().uuid('ID 不合法');

const dispatchSchema = z
  .object({
    orderItemId: uuidSchema,
    departmentId: uuidSchema,
    processName: z.string().trim().min(1, '工艺名称不能为空').max(60, '工艺名称最多 60 个字符'),
    quantity: z
      .number()
      .int('生产数量必须为整数')
      .positive('生产数量必须大于 0')
      .max(MAX_LINE_QUANTITY, `生产数量不能超过 ${MAX_LINE_QUANTITY}`),
    processUnitPriceCents: z
      .number()
      .int('工艺单价必须为整数分')
      .min(0, '工艺单价不能为负数')
      .max(MAX_UNIT_PRICE_CENTS, `工艺单价不能超过 ${MAX_UNIT_PRICE_CENTS} 分`),
    unitPriceVisible: z.boolean().default(false),
    sourcePartId: uuidSchema.optional(),
  })
  .strict();

const feedbackSchema = z
  .object({
    quantity: z
      .number()
      .int('反馈数量必须为整数')
      .positive('反馈数量必须大于 0')
      .max(MAX_LINE_QUANTITY, `反馈数量不能超过 ${MAX_LINE_QUANTITY}`),
    note: z.string().trim().max(500, '备注最多 500 个字符').nullable().optional(),
  })
  .strict();

const productionInclude = {
  order: { select: { id: true, orderNo: true, status: true, dueDate: true } },
  department: { select: { id: true, code: true, name: true } },
  createdBy: { select: { id: true, name: true } },
  feedbacks: { select: { quantity: true } },
} as const;

type ProductionWithRelations = Prisma.ProductionOrderGetPayload<{ include: typeof productionInclude }>;

function session(request: FastifyRequest): AuthSession {
  if (!request.auth) throw new AppError('UNAUTHENTICATED', 401, '请先登录');
  return request.auth;
}

function completedQuantity(task: { feedbacks: Array<{ quantity: number }> }): number {
  return task.feedbacks.reduce((sum, feedback) => sum + feedback.quantity, 0);
}

function serializeTask(task: ProductionWithRelations, includePrice: boolean) {
  const completed = completedQuantity(task);
  const payload = {
    id: task.id,
    orderId: task.orderId,
    orderNo: task.order.orderNo,
    orderStatus: task.order.status,
    orderItemId: task.orderItemId,
    department: task.department,
    product: {
      code: task.productCode,
      name: task.productName,
      spec: task.productSpec,
    },
    sourcePart: task.sourcePartId
      ? {
          id: task.sourcePartId,
          code: task.sourcePartCode,
          name: task.sourcePartName,
          spec: task.sourcePartSpec,
        }
      : null,
    processName: task.processName,
    quantity: task.quantity,
    completedQuantity: completed,
    remainingQuantity: Math.max(task.quantity - completed, 0),
    status: task.status,
    unitPriceVisible: task.unitPriceVisible,
    ...(includePrice ? { processUnitPriceCents: task.processUnitPriceCents } : {}),
    dueDate: task.order.dueDate.toISOString(),
    createdBy: task.createdBy,
    createdAt: task.createdAt.toISOString(),
    updatedAt: task.updatedAt.toISOString(),
  };
  const forbidden = includePrice
    ? COST_FIELDS.filter((field) => field !== 'processUnitPriceCents')
    : COST_FIELDS;
  return projectForRole(payload, Object.keys(payload), forbidden);
}

function isUniqueOrderItemError(error: unknown): boolean {
  return (
    error instanceof Prisma.PrismaClientKnownRequestError &&
    error.code === 'P2002' &&
    Array.isArray(error.meta?.target) &&
    (error.meta.target as string[]).includes('orderItemId')
  );
}

export const productionRoutes: FastifyPluginAsync = async (app) => {
  app.addHook('preHandler', authenticate);

  /**
   * Dispatch the single M production task. The order row is locked, then every
   * purchase line is checked for full arrival. The quantity must equal the
   * ordered line because M creates exactly one task per order item.
   */
  app.post(
    '/api/v1/orders/:orderId/production-orders',
    { preHandler: [requireRole('ADMIN')] },
    async (request, reply) => {
      const params = z.object({ orderId: uuidSchema }).parse(request.params);
      const body = dispatchSchema.parse(request.body);
      const actor = session(request).user;

      let created: ProductionWithRelations;
      try {
        created = await prisma.$transaction(async (tx) => {
          const locked = await tx.$queryRaw<Array<{ id: string; status: string }>>`
            SELECT "id", "status"::text AS "status"
            FROM "Order"
            WHERE "id" = ${params.orderId}
            FOR UPDATE
          `;
          if (locked.length === 0) throw notFound('订单不存在');

          const order = await tx.order.findUnique({
            where: { id: params.orderId },
            include: {
              items: true,
              purchaseOrders: {
                include: { items: { include: { arrivals: { select: { quantity: true } } } } },
              },
            },
          });
          if (!order) throw notFound('订单不存在');

          const item = order.items.find((candidate) => candidate.id === body.orderItemId);
          if (!item) throw badRequest('ORDER_ITEM_NOT_IN_ORDER', '产品明细不属于当前订单');

          const existing = await tx.productionOrder.findUnique({
            where: { orderItemId: item.id },
            select: { id: true },
          });
          if (existing) throw conflict('PRODUCTION_ALREADY_EXISTS', '该产品明细已下发生产任务');

          if (order.status !== 'PURCHASING') {
            throw conflict('ORDER_NOT_PRODUCIBLE', '订单当前状态不能下发生产', { status: order.status });
          }

          const purchaseItems = order.purchaseOrders.flatMap((purchase) => purchase.items);
          if (purchaseItems.length === 0) {
            throw conflict('PRODUCTION_NOT_READY', '订单尚未创建采购单，不能下发生产');
          }
          const notArrived = purchaseItems.filter((purchaseItem) => {
            const arrived = purchaseItem.arrivals.reduce((sum, arrival) => sum + arrival.quantity, 0);
            return arrived < purchaseItem.quantity;
          });
          if (notArrived.length > 0) {
            throw conflict('PRODUCTION_NOT_READY', '采购尚未全部到货，不能下发生产', {
              pendingPurchaseItemIds: notArrived.map((purchaseItem) => purchaseItem.id),
            });
          }

          if (body.quantity !== item.quantity) {
            throw badRequest(
              'PRODUCTION_QUANTITY_MISMATCH',
              '当前版本一张订单明细只下发一个生产任务，数量必须等于订单数量',
              { ordered: item.quantity, requested: body.quantity },
            );
          }

          const department = await tx.department.findFirst({
            where: {
              id: body.departmentId,
              category: 'PRODUCTION',
              active: true,
              deletedAt: null,
            },
          });
          if (!department) throw badRequest('INVALID_DEPARTMENT', '生产部门不存在、已停用或类别不正确');

          const source = body.sourcePartId
            ? purchaseItems.find((purchaseItem) => purchaseItem.partId === body.sourcePartId)
            : purchaseItems[0];
          if (!source) throw badRequest('INVALID_SOURCE_PART', '来源配件必须属于本订单的采购明细');

          const task = await tx.productionOrder.create({
            data: {
              orderId: order.id,
              orderItemId: item.id,
              departmentId: department.id,
              departmentName: department.name,
              productCode: item.productCode,
              productName: item.productName,
              productSpec: item.productSpec,
              sourcePartId: source.partId,
              sourcePartCode: source.partCode,
              sourcePartName: source.partName,
              sourcePartSpec: source.partSpec,
              processName: body.processName,
              quantity: body.quantity,
              processUnitPriceCents: body.processUnitPriceCents,
              unitPriceVisible: body.unitPriceVisible,
              status: 'PENDING',
              dueDate: order.dueDate,
              createdById: actor.id,
            },
            include: productionInclude,
          });

          assertTransition(order.status, 'IN_PRODUCTION');
          await tx.order.update({ where: { id: order.id }, data: { status: 'IN_PRODUCTION' } });

          await writeAudit(tx, {
            actorId: actor.id,
            action: 'production.dispatch',
            resourceType: 'ProductionOrder',
            resourceId: task.id,
            requestId: request.id,
            result: 'SUCCESS',
            after: serializeTask(task, true),
          });

          await recordOrderEvent(tx, {
            orderId: order.id,
            type: ORDER_EVENT_TYPES.PRODUCTION_DISPATCHED,
            actorId: actor.id,
            actorRole: actor.role,
            resourceType: 'ProductionOrder',
            resourceId: task.id,
            quantity: task.quantity,
            fromStatus: 'PURCHASING',
            toStatus: 'IN_PRODUCTION',
            metadata: { departmentName: task.departmentName, processName: task.processName },
          });

          return task;
        });
      } catch (error) {
        if (isUniqueOrderItemError(error)) {
          throw conflict('PRODUCTION_ALREADY_EXISTS', '该产品明细已下发生产任务');
        }
        throw error;
      }

      return reply.code(201).send({ data: serializeTask(created, true) });
    },
  );

  app.get(
    '/api/v1/orders/:orderId/production-orders',
    { preHandler: [requireRole('ADMIN')] },
    async (request) => {
      const params = z.object({ orderId: uuidSchema }).parse(request.params);
      const order = await prisma.order.findUnique({ where: { id: params.orderId }, select: { id: true } });
      if (!order) throw notFound('订单不存在');
      const rows = await prisma.productionOrder.findMany({
        where: { orderId: order.id },
        include: productionInclude,
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      });
      return { data: rows.map((task) => serializeTask(task, true)) };
    },
  );

  app.get(
    '/api/v1/production-orders/:id',
    { preHandler: [requireRole('ADMIN', 'PRODUCTION')] },
    async (request) => {
      const params = z.object({ id: uuidSchema }).parse(request.params);
      const actor = session(request).user;
      const task = await prisma.productionOrder.findUnique({
        where: { id: params.id },
        include: productionInclude,
      });
      if (!task) throw notFound('生产任务不存在');
      if (actor.role === 'PRODUCTION' && task.departmentId !== actor.department?.id) {
        throw forbidden('该生产任务不属于当前部门');
      }
      return {
        data: serializeTask(task, actor.role === 'ADMIN' || task.unitPriceVisible),
      };
    },
  );

  app.get(
    '/api/v1/tablet/production/my-tasks',
    { preHandler: [requireRole('PRODUCTION')] },
    async (request) => {
      const actor = session(request).user;
      if (!actor.department) throw forbidden('生产账号未绑定部门');
      const rows = await prisma.productionOrder.findMany({
        where: {
          departmentId: actor.department.id,
          status: { in: ['PENDING', 'IN_PROGRESS'] },
        },
        include: productionInclude,
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      });
      return { data: rows.map((task) => serializeTask(task, task.unitPriceVisible)) };
    },
  );

  app.get(
    '/api/v1/tablet/production/order-history',
    { preHandler: [requireRole('PRODUCTION')] },
    async (request) => {
      const actor = session(request).user;
      if (!actor.department) throw forbidden('生产账号未绑定部门');
      const rows = await prisma.productionOrder.findMany({
        where: { departmentId: actor.department.id, status: 'COMPLETED' },
        include: productionInclude,
        orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
        take: 50,
      });
      return { data: rows.map((task) => serializeTask(task, task.unitPriceVisible)) };
    },
  );

  /**
   * Report completion. The idempotency key is required because a timeout can
   * leave the client unsure whether the row was written. The row lock serializes
   * concurrent reports, and the cumulative sum guard is the final authority.
   */
  app.post(
    '/api/v1/production-orders/:id/feedbacks',
    { preHandler: [requireRole('PRODUCTION')] },
    async (request, reply) => {
      const params = z.object({ id: uuidSchema }).parse(request.params);
      const body = feedbackSchema.parse(request.body);
      const actor = session(request).user;
      if (!actor.department) throw forbidden('生产账号未绑定部门');
      const rawKey = request.headers['idempotency-key'];
      const key = Array.isArray(rawKey) ? rawKey[0] : rawKey;
      if (!key) throw badRequest('IDEMPOTENCY_KEY_REQUIRED', '缺少 Idempotency-Key 请求头');

      const outcome = await runIdempotent({
        scope: 'production-feedback',
        key,
        actorId: actor.id,
        resourceId: params.id,
        request: { quantity: body.quantity, note: body.note ?? null },
        handler: async (tx) => {
          const locked = await tx.$queryRaw<Array<{ id: string; departmentId: string }>>`
            SELECT "id", "departmentId"
            FROM "ProductionOrder"
            WHERE "id" = ${params.id}
            FOR UPDATE
          `;
          if (locked.length === 0) throw notFound('生产任务不存在');

          const task = await tx.productionOrder.findUnique({
            where: { id: params.id },
            include: productionInclude,
          });
          if (!task) throw notFound('生产任务不存在');
          if (task.departmentId !== actor.department?.id) {
            throw forbidden('该生产任务不属于当前部门');
          }
          if (task.status === 'COMPLETED') {
            throw conflict('PRODUCTION_ALREADY_COMPLETED', '生产任务已完成，不能继续反馈');
          }

          const already = completedQuantity(task);
          const after = already + body.quantity;
          if (after > task.quantity) {
            throw conflict('PRODUCTION_FEEDBACK_EXCEEDS_TASK', '反馈数量超过任务剩余数量', {
              taskQuantity: task.quantity,
              alreadyCompleted: already,
              requested: body.quantity,
              remaining: task.quantity - already,
            });
          }

          const feedback = await tx.productionFeedback.create({
            data: {
              productionOrderId: task.id,
              quantity: body.quantity,
              note: body.note ?? null,
              reportedById: actor.id,
            },
          });

          await tx.productionOrder.update({
            where: { id: task.id },
            data: { status: after === task.quantity ? 'COMPLETED' : 'IN_PROGRESS' },
          });

          const updated = await tx.productionOrder.findUniqueOrThrow({
            where: { id: task.id },
            include: productionInclude,
          });

          await writeAudit(tx, {
            actorId: actor.id,
            action: 'production.feedback',
            resourceType: 'ProductionOrder',
            resourceId: task.id,
            requestId: request.id,
            result: 'SUCCESS',
            before: { completedQuantity: already, status: task.status },
            after: {
              completedQuantity: after,
              status: updated.status,
              feedbackQuantity: body.quantity,
            },
          });

          await recordOrderEvent(tx, {
            orderId: task.orderId,
            type: ORDER_EVENT_TYPES.PRODUCTION_REPORTED,
            actorId: actor.id,
            actorRole: actor.role,
            resourceType: 'ProductionFeedback',
            resourceId: feedback.id,
            quantity: body.quantity,
            metadata: { taskId: task.id, cumulativeCompleted: after },
          });

          return {
            statusCode: 201,
            body: { data: serializeTask(updated, updated.unitPriceVisible) },
          };
        },
      });

      if (outcome.replayed) {
        void reply.header('idempotency-replayed', 'true');
      }
      return reply.code(outcome.statusCode).send(outcome.body);
    },
  );

  app.get(
    '/api/v1/production-orders/:id/feedbacks',
    { preHandler: [requireRole('ADMIN', 'PRODUCTION')] },
    async (request) => {
      const params = z.object({ id: uuidSchema }).parse(request.params);
      const actor = session(request).user;
      const task = await prisma.productionOrder.findUnique({
        where: { id: params.id },
        select: { id: true, departmentId: true },
      });
      if (!task) throw notFound('生产任务不存在');
      if (actor.role === 'PRODUCTION' && task.departmentId !== actor.department?.id) {
        throw forbidden('该生产任务不属于当前部门');
      }
      const feedbacks = await prisma.productionFeedback.findMany({
        where: { productionOrderId: task.id },
        include: { reportedBy: { select: { id: true, name: true } } },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      });
      return {
        data: feedbacks.map((feedback) => ({
          id: feedback.id,
          quantity: feedback.quantity,
          note: feedback.note,
          reportedBy: feedback.reportedBy,
          createdAt: feedback.createdAt.toISOString(),
        })),
      };
    },
  );
};
