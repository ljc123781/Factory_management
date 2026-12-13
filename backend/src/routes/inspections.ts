import type { FastifyPluginAsync, FastifyRequest } from 'fastify';
import { Prisma } from '@prisma/client';
import { z } from 'zod';
import { writeAudit } from '../common/audit.js';
import { prisma } from '../common/db.js';
import { AppError, badRequest, conflict, notFound } from '../common/errors.js';
import { authenticate, requireRole } from '../auth/guards.js';
import type { AuthSession } from '../auth/session.js';
import { ORDER_EVENT_TYPES, recordOrderEvent } from '../orders/events.js';
import { assertTransition } from '../orders/state.js';

/**
 * Quality inspection (R09 M).
 *
 * Two responsibilities stay separate: QC records what was measured, the
 * administrator decides what may flow to packing. M supports only an all-
 * qualified PASS. REWORK/SCRAP are explicit 400 responses rather than silently
 * ignored inputs, and partial-quality recording is rejected at entry because M
 * has no downstream path for the unqualified quantity.
 */

const uuidSchema = z.string().uuid('ID 不合法');

const dispatchSchema = z
  .object({
    productionOrderId: uuidSchema,
    quantity: z.number().int('检验数量必须为整数').positive('检验数量必须大于 0').max(1_000_000_000),
  })
  .strict();

const resultSchema = z
  .object({
    inspectedQuantity: z.number().int('检验量必须为整数').positive('检验量必须大于 0').max(1_000_000_000),
    qualifiedQuantity: z.number().int('合格量必须为整数').min(0, '合格量不能为负数'),
    unqualifiedQuantity: z.number().int('不合格量必须为整数').min(0, '不合格量不能为负数'),
    note: z.string().trim().max(500, '备注最多 500 个字符').nullable().optional(),
  })
  .strict();

const decisionSchema = z
  .object({
    decision: z.enum(['PASS', 'REWORK', 'SCRAP']),
    note: z.string().trim().max(500, '备注最多 500 个字符').nullable().optional(),
  })
  .strict();

const inspectionInclude = {
  order: {
    select: {
      id: true,
      orderNo: true,
      status: true,
      customerName: true,
      dueDate: true,
    },
  },
  productionOrder: {
    select: {
      id: true,
      processName: true,
      quantity: true,
      productCode: true,
      productName: true,
      productSpec: true,
      department: { select: { id: true, code: true, name: true } },
    },
  },
  result: {
    include: { recordedBy: { select: { id: true, name: true } } },
  },
  createdBy: { select: { id: true, name: true } },
  decidedBy: { select: { id: true, name: true } },
} as const;

type InspectionWithRelations = Prisma.InspectionGetPayload<{ include: typeof inspectionInclude }>;

function session(request: FastifyRequest): AuthSession {
  if (!request.auth) throw new AppError('UNAUTHENTICATED', 401, '请先登录');
  return request.auth;
}

function serializeInspection(inspection: InspectionWithRelations) {
  return {
    id: inspection.id,
    orderId: inspection.orderId,
    orderNo: inspection.order.orderNo,
    orderStatus: inspection.order.status,
    customerName: inspection.order.customerName,
    dueDate: inspection.order.dueDate.toISOString(),
    productionOrderId: inspection.productionOrderId,
    status: inspection.status,
    decision: inspection.decision,
    quantity: inspection.quantity,
    passedQuantity: inspection.passedQuantity,
    processName: inspection.productionOrder.processName,
    product: {
      code: inspection.productionOrder.productCode,
      name: inspection.productionOrder.productName,
      spec: inspection.productionOrder.productSpec,
    },
    department: inspection.productionOrder.department,
    result: inspection.result
      ? {
          inspectedQuantity: inspection.result.inspectedQuantity,
          qualifiedQuantity: inspection.result.qualifiedQuantity,
          unqualifiedQuantity: inspection.result.unqualifiedQuantity,
          note: inspection.result.note,
          recordedBy: inspection.result.recordedBy,
          createdAt: inspection.result.createdAt.toISOString(),
        }
      : null,
    createdBy: inspection.createdBy,
    decidedBy: inspection.decidedBy,
    decidedAt: inspection.decidedAt?.toISOString() ?? null,
    createdAt: inspection.createdAt.toISOString(),
    updatedAt: inspection.updatedAt.toISOString(),
  };
}

export const inspectionRoutes: FastifyPluginAsync = async (app) => {
  app.addHook('preHandler', authenticate);

  app.post(
    '/api/v1/orders/:orderId/inspections',
    { preHandler: [requireRole('ADMIN')] },
    async (request, reply) => {
      const params = z.object({ orderId: uuidSchema }).parse(request.params);
      const body = dispatchSchema.parse(request.body);
      const actor = session(request).user;

      const created = await prisma.$transaction(async (tx) => {
        const locked = await tx.$queryRaw<Array<{ id: string; status: string }>>`
          SELECT "id", "status"::text AS "status"
          FROM "Order"
          WHERE "id" = ${params.orderId}
          FOR UPDATE
        `;
        if (locked.length === 0) throw notFound('订单不存在');

        const task = await tx.productionOrder.findFirst({
          where: { id: body.productionOrderId, orderId: params.orderId },
          include: { feedbacks: { select: { quantity: true } } },
        });
        if (!task) throw badRequest('INVALID_PRODUCTION_ORDER', '生产任务不属于当前订单');

        const produced = task.feedbacks.reduce((sum, feedback) => sum + feedback.quantity, 0);
        if (task.status !== 'COMPLETED' || produced !== task.quantity) {
          throw conflict('PRODUCTION_NOT_COMPLETED', '生产任务尚未全部完成，不能下发质检');
        }
        if (body.quantity !== task.quantity) {
          throw badRequest(
            'INSPECTION_QUANTITY_MISMATCH',
            `M 版本按整批检验，检验数量必须等于生产任务数量 ${task.quantity}`,
          );
        }

        const existing = await tx.inspection.findUnique({ where: { productionOrderId: task.id } });
        if (existing) throw conflict('INSPECTION_ALREADY_EXISTS', '该生产任务已下发质检');

        if (locked[0]!.status !== 'IN_PRODUCTION') {
          throw conflict('ORDER_NOT_INSPECTABLE', '只有生产中的订单可以下发质检');
        }

        const inspection = await tx.inspection.create({
          data: {
            orderId: params.orderId,
            productionOrderId: task.id,
            quantity: body.quantity,
            createdById: actor.id,
          },
          include: inspectionInclude,
        });

        assertTransition('IN_PRODUCTION', 'PENDING_QC');
        await tx.order.update({
          where: { id: params.orderId },
          data: { status: 'PENDING_QC' },
        });

        await writeAudit(tx, {
          actorId: actor.id,
          action: 'inspection.dispatch',
          resourceType: 'Inspection',
          resourceId: inspection.id,
          requestId: request.id,
          result: 'SUCCESS',
          after: serializeInspection(inspection),
        });

        await recordOrderEvent(tx, {
          orderId: params.orderId,
          type: ORDER_EVENT_TYPES.QC_DISPATCHED,
          actorId: actor.id,
          actorRole: actor.role,
          resourceType: 'Inspection',
          resourceId: inspection.id,
          quantity: inspection.quantity,
          fromStatus: 'IN_PRODUCTION',
          toStatus: 'PENDING_QC',
          metadata: { productionOrderId: inspection.productionOrder.id },
        });

        return inspection;
      });

      return reply.code(201).send({ data: serializeInspection(created) });
    },
  );

  app.get(
    '/api/v1/orders/:orderId/inspections',
    { preHandler: [requireRole('ADMIN')] },
    async (request) => {
      const params = z.object({ orderId: uuidSchema }).parse(request.params);
      const rows = await prisma.inspection.findMany({
        where: { orderId: params.orderId },
        include: inspectionInclude,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      });
      return { data: rows.map(serializeInspection) };
    },
  );

  app.get(
    '/api/v1/inspections/pending',
    { preHandler: [requireRole('QC')] },
    async (request) => {
      const rows = await prisma.inspection.findMany({
        where: { status: 'PENDING' },
        include: inspectionInclude,
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      });
      return { data: rows.map(serializeInspection) };
    },
  );

  app.get(
    '/api/v1/inspections/:id',
    { preHandler: [requireRole('ADMIN', 'QC')] },
    async (request) => {
      const params = z.object({ id: uuidSchema }).parse(request.params);
      const inspection = await prisma.inspection.findUnique({
        where: { id: params.id },
        include: inspectionInclude,
      });
      if (!inspection) throw notFound('质检单不存在');
      return { data: serializeInspection(inspection) };
    },
  );

  app.post(
    '/api/v1/inspections/:id/results',
    { preHandler: [requireRole('QC')] },
    async (request, reply) => {
      const params = z.object({ id: uuidSchema }).parse(request.params);
      const body = resultSchema.parse(request.body);
      const actor = session(request).user;

      const inspection = await prisma.$transaction(async (tx) => {
        const locked = await tx.$queryRaw<Array<{ id: string; status: string; quantity: number; orderId: string }>>`
          SELECT "id", "status"::text AS "status", "quantity", "orderId"
          FROM "Inspection"
          WHERE "id" = ${params.id}
          FOR UPDATE
        `;
        if (locked.length === 0) throw notFound('质检单不存在');
        if (locked[0]!.status !== 'PENDING') {
          throw conflict('INSPECTION_ALREADY_RECORDED', '该质检单已录入结果');
        }

        if (body.qualifiedQuantity + body.unqualifiedQuantity !== body.inspectedQuantity) {
          throw badRequest('INSPECTION_QUANTITY_MISMATCH', '合格量 + 不合格量必须等于检验量');
        }
        if (body.inspectedQuantity > locked[0]!.quantity) {
          throw badRequest('INSPECTION_EXCEEDS_DISPATCH', '检验量不能超过已下发可检量');
        }
        if (body.unqualifiedQuantity > 0) {
          throw badRequest(
            'UNQUALIFIED_NOT_SUPPORTED',
            'M 版本仅支持全合格录入，不合格返工/报废属于 F 范围',
          );
        }

        const result = await tx.inspectionResult.create({
          data: {
            inspectionId: params.id,
            inspectedQuantity: body.inspectedQuantity,
            qualifiedQuantity: body.qualifiedQuantity,
            unqualifiedQuantity: body.unqualifiedQuantity,
            note: body.note ?? null,
            recordedById: actor.id,
          },
        });

        const updated = await tx.inspection.update({
          where: { id: params.id },
          data: { status: 'RECORDED' },
          include: inspectionInclude,
        });

        await writeAudit(tx, {
          actorId: actor.id,
          action: 'inspection.record',
          resourceType: 'Inspection',
          resourceId: params.id,
          requestId: request.id,
          result: 'SUCCESS',
          after: serializeInspection(updated),
        });

        await recordOrderEvent(tx, {
          orderId: updated.orderId,
          type: ORDER_EVENT_TYPES.QC_RECORDED,
          actorId: actor.id,
          actorRole: actor.role,
          resourceType: 'InspectionResult',
          resourceId: result.id,
          quantity: body.inspectedQuantity,
          metadata: {
            inspectionId: params.id,
            qualifiedQuantity: body.qualifiedQuantity,
            unqualifiedQuantity: body.unqualifiedQuantity,
          },
        });

        return updated;
      });

      return reply.code(201).send({ data: serializeInspection(inspection) });
    },
  );

  app.post(
    '/api/v1/inspections/:id/decision',
    { preHandler: [requireRole('ADMIN')] },
    async (request) => {
      const params = z.object({ id: uuidSchema }).parse(request.params);
      const body = decisionSchema.parse(request.body);
      const actor = session(request).user;

      if (body.decision !== 'PASS') {
        throw badRequest(
          'DECISION_NOT_SUPPORTED',
          'M 版本仅支持全合格 PASS；返工/报废属于 F 范围',
        );
      }

      return prisma.$transaction(async (tx) => {
        const locked = await tx.$queryRaw<Array<{ id: string; status: string; orderId: string; decision: string | null }>>`
          SELECT "id", "status"::text AS "status", "orderId", "decision"::text AS "decision"
          FROM "Inspection"
          WHERE "id" = ${params.id}
          FOR UPDATE
        `;
        if (locked.length === 0) throw notFound('质检单不存在');

        const existing = await tx.inspection.findUnique({
          where: { id: params.id },
          include: inspectionInclude,
        });
        if (!existing) throw notFound('质检单不存在');

        // Repeated PASS is a no-op: packing quantity must not grow twice.
        if (existing.status === 'PASSED' && existing.decision === 'PASS') {
          return { data: serializeInspection(existing), replayed: true };
        }
        if (existing.status !== 'RECORDED' || !existing.result) {
          throw conflict('INSPECTION_NOT_RECORDED', '品控尚未录入检验结果，不能决策');
        }
        if (existing.result.unqualifiedQuantity > 0) {
          throw conflict(
            'PARTIAL_QUALITY_NOT_SUPPORTED',
            'M 版本只允许全合格 PASS，存在不合格量时不能放行',
          );
        }

        const updated = await tx.inspection.update({
          where: { id: params.id },
          data: {
            status: 'PASSED',
            decision: 'PASS',
            passedQuantity: existing.result.qualifiedQuantity,
            decidedById: actor.id,
            decidedAt: new Date(),
          },
          include: inspectionInclude,
        });

        if (existing.order.status !== 'PENDING_QC') {
          throw conflict('ORDER_NOT_PENDING_QC', '订单当前不在待质检状态');
        }
        assertTransition(existing.order.status, 'QC_DONE');
        await tx.order.update({
          where: { id: existing.orderId },
          data: { status: 'QC_DONE' },
        });

        await writeAudit(tx, {
          actorId: actor.id,
          action: 'inspection.pass',
          resourceType: 'Inspection',
          resourceId: params.id,
          requestId: request.id,
          result: 'SUCCESS',
          before: { status: existing.status, passedQuantity: existing.passedQuantity },
          after: { status: 'PASSED', passedQuantity: updated.passedQuantity, decision: 'PASS' },
        });

        await recordOrderEvent(tx, {
          orderId: existing.orderId,
          type: ORDER_EVENT_TYPES.QC_PASSED,
          actorId: actor.id,
          actorRole: actor.role,
          resourceType: 'Inspection',
          resourceId: params.id,
          quantity: updated.passedQuantity,
          fromStatus: 'PENDING_QC',
          toStatus: 'QC_DONE',
          metadata: { qualifiedQuantity: existing.result.qualifiedQuantity },
        });

        return { data: serializeInspection(updated), replayed: false };
      });
    },
  );
};
