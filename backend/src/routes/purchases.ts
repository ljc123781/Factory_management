import type { FastifyPluginAsync, FastifyRequest } from 'fastify';
import { Prisma } from '@prisma/client';
import { z } from 'zod';
import { writeAudit } from '../common/audit.js';
import { prisma } from '../common/db.js';
import { AppError, badRequest, conflict, notFound } from '../common/errors.js';
import {
  MAX_LINE_QUANTITY,
  MAX_UNIT_PRICE_CENTS,
  multiplyCents,
  sumCents,
} from '../common/money.js';
import { authenticate, requireRole } from '../auth/guards.js';
import type { AuthSession } from '../auth/session.js';
import { nextPurchaseNo } from '../purchases/purchase-number.js';
import { ORDER_EVENT_TYPES, recordOrderEvent } from '../orders/events.js';
import { assertTransition } from '../orders/state.js';

/**
 * Purchase order APIs (R04 M).
 *
 * M scope is one purchase order per business order and one purchase line. The
 * supplier and part are selected manually; their descriptive fields and the
 * negotiated unit price are snapshotted so master-data edits never rewrite a
 * historical purchase. The unique `orderId` in the schema makes a duplicate
 * create impossible even under concurrent retries.
 */

const uuidSchema = z.string().uuid('ID 不合法');

const createPurchaseSchema = z
  .object({
    supplierId: uuidSchema,
    remark: z.string().trim().max(500, '备注最多 500 个字符').nullable().optional(),
    items: z
      .array(
        z
          .object({
            orderItemId: uuidSchema,
            partId: uuidSchema,
            quantity: z
              .number()
              .int('采购数量必须为整数')
              .positive('采购数量必须大于 0')
              .max(MAX_LINE_QUANTITY, `采购数量不能超过 ${MAX_LINE_QUANTITY}`),
            unitPriceCents: z
              .number()
              .int('采购单价必须为整数分')
              .min(0, '采购单价不能为负数')
              .max(MAX_UNIT_PRICE_CENTS, `采购单价不能超过 ${MAX_UNIT_PRICE_CENTS} 分`),
          })
          .strict(),
      )
      .length(1, '当前版本每张采购单只支持一个配件明细'),
  })
  .strict();

const purchaseInclude = {
  order: { select: { id: true, orderNo: true, status: true } },
  supplier: { select: { id: true, code: true, name: true } },
  createdBy: { select: { id: true, name: true, email: true } },
  items: {
    orderBy: { createdAt: 'asc' as const },
    include: { arrivals: { select: { quantity: true } } },
  },
} as const;

type PurchaseWithItems = Prisma.PurchaseOrderGetPayload<{ include: typeof purchaseInclude }>;

function session(request: FastifyRequest): AuthSession {
  if (!request.auth) throw new AppError('UNAUTHENTICATED', 401, '请先登录');
  return request.auth;
}

function serializePurchase(purchase: PurchaseWithItems) {
  const items = purchase.items.map((item) => {
    const arrivedQuantity = item.arrivals.reduce((sum, arrival) => sum + arrival.quantity, 0);
    return {
      id: item.id,
      orderItemId: item.orderItemId,
      partId: item.partId,
      partCode: item.partCode,
      partName: item.partName,
      partSpec: item.partSpec,
      partUnit: item.partUnit,
      quantity: item.quantity,
      unitPriceCents: item.unitPriceCents,
      lineAmountCents: multiplyCents(item.unitPriceCents, item.quantity),
      arrivedQuantity,
      remainingQuantity: item.quantity - arrivedQuantity,
    };
  });
  return {
    id: purchase.id,
    purchaseNo: purchase.purchaseNo,
    orderId: purchase.orderId,
    order: purchase.order,
    supplier: {
      id: purchase.supplierId,
      code: purchase.supplierCode,
      name: purchase.supplierName,
      contactName: purchase.supplierContact,
      phone: purchase.supplierPhone,
    },
    status: purchase.status,
    remark: purchase.remark,
    createdBy: purchase.createdBy,
    totalAmountCents: sumCents(items.map((item) => item.lineAmountCents)),
    createdAt: purchase.createdAt.toISOString(),
    updatedAt: purchase.updatedAt.toISOString(),
    items,
  };
}

function isUniqueOrderIdError(error: unknown): boolean {
  return (
    error instanceof Prisma.PrismaClientKnownRequestError &&
    error.code === 'P2002' &&
    Array.isArray(error.meta?.target) &&
    (error.meta.target as string[]).includes('orderId')
  );
}

export const purchaseRoutes: FastifyPluginAsync = async (app) => {
  app.addHook('preHandler', authenticate);

  app.post(
    '/api/v1/orders/:orderId/purchase-orders',
    { preHandler: [requireRole('ADMIN')] },
    async (request, reply) => {
      const params = z.object({ orderId: uuidSchema }).parse(request.params);
      const body = createPurchaseSchema.parse(request.body);
      const actor = session(request).user;

      let created: PurchaseWithItems;
      try {
        created = await prisma.$transaction(async (tx) => {
          const order = await tx.order.findUnique({
            where: { id: params.orderId },
            include: { purchaseOrders: { select: { id: true } } },
          });
          if (!order) throw notFound('订单不存在');
          if (order.purchaseOrders.length > 0) {
            throw conflict('PURCHASE_ALREADY_EXISTS', '该订单已创建采购单');
          }
          if (order.status !== 'PENDING_PURCHASE' && order.status !== 'PURCHASING') {
            throw conflict('ORDER_NOT_PURCHASABLE', '订单当前状态不能创建采购单');
          }

          const supplier = await tx.supplier.findFirst({
            where: { id: body.supplierId, active: true, deletedAt: null },
          });
          if (!supplier) throw badRequest('INVALID_SUPPLIER', '供应商不存在或已停用');

          const line = body.items[0]!;
          const orderItem = await tx.orderItem.findFirst({
            where: { id: line.orderItemId, orderId: order.id },
          });
          if (!orderItem) {
            throw badRequest('ORDER_ITEM_NOT_IN_ORDER', '订单明细不属于当前订单', {
              orderId: order.id,
              orderItemId: line.orderItemId,
            });
          }

          const part = await tx.part.findFirst({
            where: { id: line.partId, active: true, deletedAt: null },
          });
          if (!part) throw badRequest('INVALID_PART', '配件不存在或已停用');

          const purchaseNo = await nextPurchaseNo(tx);
          const purchase = await tx.purchaseOrder.create({
            data: {
              purchaseNo,
              orderId: order.id,
              supplierId: supplier.id,
              supplierCode: supplier.code,
              supplierName: supplier.name,
              supplierContact: supplier.contactName,
              supplierPhone: supplier.phone,
              remark: body.remark ?? null,
              createdById: actor.id,
              items: {
                create: {
                  orderItemId: orderItem.id,
                  partId: part.id,
                  partCode: part.code,
                  partName: part.name,
                  partSpec: part.spec,
                  partUnit: part.unit,
                  quantity: line.quantity,
                  unitPriceCents: line.unitPriceCents,
                },
              },
            },
            include: purchaseInclude,
          });

          if (order.status === 'PENDING_PURCHASE') {
            assertTransition(order.status, 'PURCHASING');
            await tx.order.update({ where: { id: order.id }, data: { status: 'PURCHASING' } });
          }

          await writeAudit(tx, {
            actorId: actor.id,
            action: 'purchase.create',
            resourceType: 'PurchaseOrder',
            resourceId: purchase.id,
            requestId: request.id,
            result: 'SUCCESS',
            after: serializePurchase(purchase),
          });

          await recordOrderEvent(tx, {
            orderId: order.id,
            type: ORDER_EVENT_TYPES.PURCHASE_CREATED,
            actorId: actor.id,
            actorRole: actor.role,
            resourceType: 'PurchaseOrder',
            resourceId: purchase.id,
            quantity: purchase.items[0]?.quantity ?? null,
            fromStatus: 'PENDING_PURCHASE',
            toStatus: 'PURCHASING',
            metadata: { purchaseNo: purchase.purchaseNo, supplierName: purchase.supplierName },
          });

          return purchase;
        });
      } catch (error) {
        if (isUniqueOrderIdError(error)) {
          throw conflict('PURCHASE_ALREADY_EXISTS', '该订单已创建采购单');
        }
        throw error;
      }

      return reply.code(201).send({ data: serializePurchase(created) });
    },
  );

  app.get(
    '/api/v1/orders/:orderId/purchase-orders',
    { preHandler: [requireRole('ADMIN')] },
    async (request) => {
      const params = z.object({ orderId: uuidSchema }).parse(request.params);
      const order = await prisma.order.findUnique({ where: { id: params.orderId } });
      if (!order) throw notFound('订单不存在');

      const rows = await prisma.purchaseOrder.findMany({
        where: { orderId: order.id },
        include: purchaseInclude,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      });
      return { data: rows.map(serializePurchase) };
    },
  );

  app.get(
    '/api/v1/purchase-orders/:id',
    { preHandler: [requireRole('ADMIN')] },
    async (request) => {
      const params = z.object({ id: uuidSchema }).parse(request.params);
      const purchase = await prisma.purchaseOrder.findUnique({
        where: { id: params.id },
        include: purchaseInclude,
      });
      if (!purchase) throw notFound('采购单不存在');
      return { data: serializePurchase(purchase) };
    },
  );
};
