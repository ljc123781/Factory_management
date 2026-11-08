import type { FastifyPluginAsync, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { writeAudit } from '../common/audit.js';
import { prisma } from '../common/db.js';
import { AppError, badRequest, notFound } from '../common/errors.js';
import { authenticate, requireRole } from '../auth/guards.js';
import type { AuthSession } from '../auth/session.js';
import { nextOrderNo, shanghaiDateKey } from '../orders/order-number.js';

/**
 * Order creation and read APIs (R03 M).
 *
 * The M version accepts exactly one product line per order. Persistence keeps
 * multi-line capability for the optional F work, but the HTTP contract stays
 * narrow so callers cannot accidentally create a shape the UI does not support.
 */

const uuidSchema = z.string().uuid('ID 不合法');

const dueDateSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, '交期格式必须为 YYYY-MM-DD')
  .refine(isValidBusinessDate, '交期不是有效日期')
  .transform((value) => new Date(`${value}T00:00:00+08:00`));

function isValidBusinessDate(value: string): boolean {
  const date = new Date(`${value}T00:00:00+08:00`);
  return !Number.isNaN(date.getTime()) && shanghaiDateKey(date) === value.replaceAll('-', '');
}

const createOrderSchema = z
  .object({
    customerId: uuidSchema,
    dueDate: dueDateSchema,
    remark: z.string().trim().max(500, '备注最多 500 个字符').nullable().optional(),
    items: z
      .array(
        z.object({
          partId: uuidSchema,
          quantity: z.number().int('数量必须为整数').positive('数量必须大于 0').max(1_000_000_000),
          unitPriceCents: z
            .number()
            .int('单价必须为整数分')
            .min(0, '单价不能为负数')
            .max(1_000_000_000_000),
        }),
      )
      .length(1, '当前版本每张订单只支持一个产品明细'),
  })
  .strict();

const listQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
  search: z.string().trim().max(100).optional(),
  status: z
    .enum([
      'PENDING_PURCHASE',
      'PURCHASING',
      'IN_PRODUCTION',
      'PENDING_QC',
      'QC_DONE',
      'PACKING',
      'SHIPPING',
      'COMPLETED',
    ])
    .optional(),
});

const orderInclude = {
  items: { orderBy: { createdAt: 'asc' as const } },
} as const;

type OrderWithItems = Awaited<ReturnType<typeof findOrder>>;

function findOrder(id: string) {
  return prisma.order.findUniqueOrThrow({ where: { id }, include: orderInclude });
}

function session(request: FastifyRequest): AuthSession {
  if (!request.auth) throw new AppError('UNAUTHENTICATED', 401, '请先登录');
  return request.auth;
}

function parseListQuery(request: FastifyRequest) {
  return listQuerySchema.parse(request.query);
}

function totalAmount(order: { items: Array<{ quantity: number; unitPriceCents: number }> }): number {
  return order.items.reduce((sum, item) => sum + item.quantity * item.unitPriceCents, 0);
}

function serializeOrder(order: OrderWithItems) {
  return {
    id: order.id,
    orderNo: order.orderNo,
    customer: {
      id: order.customerId,
      code: order.customerCode,
      name: order.customerName,
      contactName: order.customerContactName,
      phone: order.customerPhone,
    },
    dueDate: order.dueDate.toISOString(),
    status: order.status,
    remark: order.remark,
    createdById: order.createdById,
    createdAt: order.createdAt.toISOString(),
    updatedAt: order.updatedAt.toISOString(),
    totalAmountCents: totalAmount(order),
    items: order.items.map((item) => ({
      id: item.id,
      partId: item.partId,
      productCode: item.productCode,
      productName: item.productName,
      productSpec: item.productSpec,
      quantity: item.quantity,
      unitPriceCents: item.unitPriceCents,
      lineAmountCents: item.quantity * item.unitPriceCents,
    })),
  };
}

export const orderRoutes: FastifyPluginAsync = async (app) => {
  app.addHook('preHandler', authenticate);

  app.post('/api/v1/orders', { preHandler: [requireRole('ADMIN')] }, async (request, reply) => {
    const body = createOrderSchema.parse(request.body);
    const actor = session(request).user;

    const created = await prisma.$transaction(async (tx) => {
      const customer = await tx.customer.findFirst({
        where: { id: body.customerId, active: true, deletedAt: null },
      });
      if (!customer) throw badRequest('INVALID_CUSTOMER', '客户不存在或已停用');

      const part = await tx.part.findFirst({
        where: { id: body.items[0]!.partId, active: true, deletedAt: null },
      });
      if (!part) throw badRequest('INVALID_PART', '产品不存在或已停用');

      const orderNo = await nextOrderNo(tx);
      const order = await tx.order.create({
        data: {
          orderNo,
          customerId: customer.id,
          customerCode: customer.code,
          customerName: customer.name,
          customerContactName: customer.contactName,
          customerPhone: customer.phone,
          dueDate: body.dueDate,
          remark: body.remark ?? null,
          createdById: actor.id,
          items: {
            create: {
              partId: part.id,
              productCode: part.code,
              productName: part.name,
              productSpec: part.spec,
              quantity: body.items[0]!.quantity,
              unitPriceCents: body.items[0]!.unitPriceCents,
            },
          },
        },
        include: orderInclude,
      });

      await writeAudit(tx, {
        actorId: actor.id,
        action: 'order.create',
        resourceType: 'Order',
        resourceId: order.id,
        requestId: request.id,
        result: 'SUCCESS',
        after: serializeOrder(order),
      });

      return order;
    });

    return reply.code(201).send({ data: serializeOrder(created) });
  });

  app.get('/api/v1/orders', { preHandler: [requireRole('ADMIN')] }, async (request) => {
    const query = parseListQuery(request);
    const where = {
      ...(query.status ? { status: query.status } : {}),
      ...(query.search
        ? {
            OR: [
              { orderNo: { contains: query.search, mode: 'insensitive' as const } },
              { customerName: { contains: query.search, mode: 'insensitive' as const } },
              { customerCode: { contains: query.search, mode: 'insensitive' as const } },
            ],
          }
        : {}),
    };

    const [rows, total] = await prisma.$transaction([
      prisma.order.findMany({
        where,
        include: orderInclude,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
      }),
      prisma.order.count({ where }),
    ]);

    return {
      data: rows.map((order) => ({
        id: order.id,
        orderNo: order.orderNo,
        customerName: order.customerName,
        dueDate: order.dueDate.toISOString(),
        status: order.status,
        itemCount: order.items.length,
        totalAmountCents: totalAmount(order),
        createdAt: order.createdAt.toISOString(),
      })),
      pagination: {
        page: query.page,
        pageSize: query.pageSize,
        total,
        totalPages: Math.ceil(total / query.pageSize),
      },
    };
  });

  app.get('/api/v1/orders/:id', { preHandler: [requireRole('ADMIN')] }, async (request) => {
    const params = z.object({ id: uuidSchema }).parse(request.params);
    const order = await prisma.order.findUnique({
      where: { id: params.id },
      include: {
        ...orderInclude,
        createdBy: { select: { id: true, name: true, email: true } },
      },
    });
    if (!order) throw notFound('订单不存在');
    return {
      data: {
        ...serializeOrder(order),
        createdBy: order.createdBy,
      },
    };
  });

  app.get(
    '/api/v1/orders/:id/operation-summary',
    { preHandler: [requireRole('ADMIN')] },
    async (request) => {
      const params = z.object({ id: uuidSchema }).parse(request.params);
      const order = await prisma.order.findUnique({
        where: { id: params.id },
        include: {
          items: true,
          purchaseOrders: {
            include: { items: { include: { arrivals: { select: { quantity: true } } } } },
          },
          productionOrders: {
            include: { feedbacks: { select: { quantity: true } } },
          },
          inspections: {
            select: {
              id: true,
              productionOrderId: true,
              status: true,
              passedQuantity: true,
            },
          },
          packingRecords: {
            select: { orderItemId: true, quantity: true },
          },
          shipments: {
            select: { orderItemId: true, quantity: true },
          },
        },
      });
      if (!order) throw notFound('订单不存在');

      const purchasedByItem = new Map<string, number>();
      const arrivedByItem = new Map<string, number>();
      const producedByItem = new Map<string, number>();
      const passedByItem = new Map<string, number>();
      const packedByItem = new Map<string, number>();
      const shippedByItem = new Map<string, number>();
      for (const purchase of order.purchaseOrders) {
        for (const item of purchase.items) {
          purchasedByItem.set(
            item.orderItemId,
            (purchasedByItem.get(item.orderItemId) ?? 0) + item.quantity,
          );
          const arrived = item.arrivals.reduce((sum, arrival) => sum + arrival.quantity, 0);
          arrivedByItem.set(item.orderItemId, (arrivedByItem.get(item.orderItemId) ?? 0) + arrived);
        }
      }
      for (const task of order.productionOrders) {
        const completed = task.feedbacks.reduce((sum, feedback) => sum + feedback.quantity, 0);
        producedByItem.set(task.orderItemId, (producedByItem.get(task.orderItemId) ?? 0) + completed);
      }
      const taskByOrderItem = new Map(order.productionOrders.map((task) => [task.id, task.orderItemId]));
      for (const inspection of order.inspections) {
        const orderItemId = taskByOrderItem.get(inspection.productionOrderId);
        if (!orderItemId) continue;
        passedByItem.set(orderItemId, (passedByItem.get(orderItemId) ?? 0) + inspection.passedQuantity);
      }
      for (const record of order.packingRecords) {
        packedByItem.set(
          record.orderItemId,
          (packedByItem.get(record.orderItemId) ?? 0) + record.quantity,
        );
      }
      for (const record of order.shipments) {
        shippedByItem.set(
          record.orderItemId,
          (shippedByItem.get(record.orderItemId) ?? 0) + record.quantity,
        );
      }

      // Downstream aggregates are added when those tables land; the response
      // shape stays stable.
      const perItem = order.items.map((item) => ({
        itemId: item.id,
        ordered: item.quantity,
        purchased: purchasedByItem.get(item.id) ?? 0,
        arrived: arrivedByItem.get(item.id) ?? 0,
        produced: producedByItem.get(item.id) ?? 0,
        passed: passedByItem.get(item.id) ?? 0,
        packed: packedByItem.get(item.id) ?? 0,
        shipped: shippedByItem.get(item.id) ?? 0,
      }));
      const purchasedTotal = [...purchasedByItem.values()].reduce((sum, value) => sum + value, 0);
      const arrivedTotal = [...arrivedByItem.values()].reduce((sum, value) => sum + value, 0);
      const allowedActions: string[] = [];
      if (order.status === 'PENDING_PURCHASE') {
        allowedActions.push('CREATE_PURCHASE');
      } else if (order.status === 'PURCHASING') {
        if (arrivedTotal < purchasedTotal) {
          allowedActions.push('RECEIVE_PURCHASE');
        } else if (purchasedTotal > 0 && order.productionOrders.length === 0) {
          allowedActions.push('DISPATCH_PRODUCTION');
        }
      } else if (order.status === 'IN_PRODUCTION') {
        const productionComplete =
          order.productionOrders.length > 0 &&
          order.productionOrders.every((task) => {
            const completed = task.feedbacks.reduce((sum, feedback) => sum + feedback.quantity, 0);
            return task.status === 'COMPLETED' && completed === task.quantity;
          });
        if (productionComplete && order.inspections.length === 0) {
          allowedActions.push('DISPATCH_QC');
        }
      } else if (order.status === 'PENDING_QC') {
        if (order.inspections.some((inspection) => inspection.status === 'RECORDED')) {
          allowedActions.push('DECIDE_QC');
        }
      } else if (order.status === 'QC_DONE') {
        const passedTotal = [...passedByItem.values()].reduce((sum, value) => sum + value, 0);
        if (passedTotal > 0 && order.packingRecords.length === 0) {
          allowedActions.push('DISPATCH_PACKING');
        }
      } else if (order.status === 'PACKING') {
        const packedTotal = [...packedByItem.values()].reduce((sum, value) => sum + value, 0);
        if (packedTotal > 0) {
          allowedActions.push('TRIGGER_SHIPMENT');
        }
      }

      return {
        data: {
          orderId: order.id,
          status: order.status,
          perItem,
          allowedActions,
          generatedAt: new Date().toISOString(),
        },
      };
    },
  );
};
