import type { FastifyPluginAsync } from 'fastify';
import type { Role } from '@prisma/client';
import { z } from 'zod';
import { prisma } from '../common/db.js';
import { AppError, badRequest, notFound } from '../common/errors.js';
import { writeAudit } from '../common/audit.js';
import { authenticate, requireRole } from '../auth/guards.js';

/**
 * On-site exception reporting (R22 M).
 *
 * A report is an observation, not a business transition: it never changes an
 * order quantity, task completion or order status. The only write is the report
 * row plus its audit entry, in one transaction. Processing state, assignee and
 * feedback are F and intentionally absent in this version.
 */

const SITE_ROLES = ['LOGISTICS', 'PRODUCTION', 'QC', 'PACKAGING'] as const;

const taskForbidden = () =>
  new AppError('EXCEPTION_TASK_FORBIDDEN', 403, '只能上报本部门的生产任务');

const uuidSchema = z.string().uuid('ID 不合法');

const createSchema = z.object({
  orderId: uuidSchema,
  productionOrderId: uuidSchema.nullish(),
  description: z.string().trim().min(5, '请至少填写 5 个字').max(1000, '最多 1000 个字'),
});

const listQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
  search: z.string().trim().max(100).optional(),
});

const exceptionSelect = {
  id: true,
  orderId: true,
  orderNo: true,
  customerName: true,
  productionOrderId: true,
  productName: true,
  processName: true,
  productionDepartmentName: true,
  description: true,
  reporterId: true,
  reporterName: true,
  reporterEmail: true,
  reporterRole: true,
  reporterDepartmentName: true,
  createdAt: true,
} as const;

type ExceptionRow = {
  id: string;
  orderId: string;
  orderNo: string;
  customerName: string;
  productionOrderId: string | null;
  productName: string | null;
  processName: string | null;
  productionDepartmentName: string | null;
  description: string;
  reporterId: string;
  reporterName: string;
  reporterEmail: string;
  reporterRole: Role;
  reporterDepartmentName: string | null;
  createdAt: Date;
};

function serialize(row: ExceptionRow) {
  return {
    id: row.id,
    orderId: row.orderId,
    orderNo: row.orderNo,
    customerName: row.customerName,
    productionOrderId: row.productionOrderId,
    productionTask: row.productionOrderId
      ? {
          productName: row.productName,
          processName: row.processName,
          departmentName: row.productionDepartmentName,
        }
      : null,
    description: row.description,
    reporter: {
      id: row.reporterId,
      name: row.reporterName,
      email: row.reporterEmail,
      role: row.reporterRole,
      departmentName: row.reporterDepartmentName,
    },
    createdAt: row.createdAt,
  };
}

function listWhere(role: Role, userId: string, search?: string) {
  const filters = [];
  if (role !== 'ADMIN') filters.push({ reporterId: userId });
  if (search) {
    filters.push({
      OR: [
        { orderNo: { contains: search, mode: 'insensitive' as const } },
        { customerName: { contains: search, mode: 'insensitive' as const } },
        { reporterName: { contains: search, mode: 'insensitive' as const } },
        { description: { contains: search, mode: 'insensitive' as const } },
      ],
    });
  }
  return filters.length ? { AND: filters } : {};
}

export const exceptionRoutes: FastifyPluginAsync = async (app) => {
  app.addHook('preHandler', authenticate);

  app.get(
    '/api/v1/tablet/exceptions/options',
    { preHandler: [requireRole(...SITE_ROLES)] },
    async (request) => {
      const user = request.auth!.user;
      const isProduction = user.role === 'PRODUCTION';
      const departmentId = user.department?.id;

      if (isProduction && !departmentId) {
        throw new AppError('EXCEPTION_DEPARTMENT_REQUIRED', 403, '当前账号未分配生产部门');
      }

      const orders = await prisma.order.findMany({
        where: {
          status: { not: 'COMPLETED' },
          ...(isProduction
            ? { productionOrders: { some: { departmentId: departmentId! } } }
            : {}),
        },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: 100,
        select: {
          id: true,
          orderNo: true,
          customerName: true,
          status: true,
          items: {
            take: 1,
            select: { productName: true, productSpec: true, quantity: true },
          },
          productionOrders: {
            where: isProduction ? { departmentId: departmentId! } : undefined,
            take: 1,
            orderBy: { createdAt: 'desc' },
            select: {
              id: true,
              productName: true,
              processName: true,
              departmentName: true,
              status: true,
              quantity: true,
              feedbacks: { select: { quantity: true } },
            },
          },
        },
      });

      return {
        data: orders.map((order) => {
          const task = isProduction ? order.productionOrders[0] : undefined;
          return {
            id: order.id,
            orderNo: order.orderNo,
            customerName: order.customerName,
            status: order.status,
            productName: order.items[0]?.productName ?? null,
            productSpec: order.items[0]?.productSpec ?? null,
            quantity: order.items[0]?.quantity ?? null,
            productionTask: task
              ? {
                  id: task.id,
                  productName: task.productName,
                  processName: task.processName,
                  departmentName: task.departmentName,
                  status: task.status,
                  quantity: task.quantity,
                  completedQuantity: task.feedbacks.reduce((sum, row) => sum + row.quantity, 0),
                }
              : null,
          };
        }),
      };
    },
  );

  app.post(
    '/api/v1/tablet/exceptions',
    { preHandler: [requireRole(...SITE_ROLES)] },
    async (request, reply) => {
      const user = request.auth!.user;
      const input = createSchema.parse(request.body);

      const order = await prisma.order.findUnique({
        where: { id: input.orderId },
        select: {
          id: true,
          orderNo: true,
          customerName: true,
        },
      });
      if (!order) throw notFound('订单不存在');

      let task: {
        id: string;
        orderId: string;
        productName: string;
        processName: string;
        departmentId: string;
        departmentName: string;
      } | null = null;

      if (input.productionOrderId) {
        if (user.role !== 'PRODUCTION') {
          throw taskForbidden();
        }
        task = await prisma.productionOrder.findUnique({
          where: { id: input.productionOrderId },
          select: {
            id: true,
            orderId: true,
            productName: true,
            processName: true,
            departmentId: true,
            departmentName: true,
          },
        });
        if (!task) throw notFound('生产任务不存在');
        if (task.orderId !== order.id) {
          throw badRequest('EXCEPTION_TASK_ORDER_MISMATCH', '生产任务不属于所选订单');
        }
        if (!user.department || task.departmentId !== user.department.id) {
          throw taskForbidden();
        }
      }

      const row = await prisma.$transaction(async (tx) => {
        const created = await tx.exceptionReport.create({
          data: {
            orderId: order.id,
            orderNo: order.orderNo,
            customerName: order.customerName,
            productionOrderId: task?.id ?? null,
            productName: task?.productName ?? null,
            processName: task?.processName ?? null,
            productionDepartmentName: task?.departmentName ?? null,
            description: input.description,
            reporterId: user.id,
            reporterName: user.name,
            reporterEmail: user.email,
            reporterRole: user.role,
            reporterDepartmentName: user.department?.name ?? null,
          },
          select: exceptionSelect,
        });

        await writeAudit(tx, {
          actorId: user.id,
          action: 'exception.report',
          resourceType: 'ExceptionReport',
          resourceId: created.id,
          requestId: request.id,
          result: 'SUCCESS',
          after: {
            orderNo: created.orderNo,
            productionOrderId: created.productionOrderId,
            description: created.description,
          },
          metadata: { reporterRole: user.role },
          ip: request.ip,
        });

        return created;
      });

      return reply.code(201).send({ data: serialize(row) });
    },
  );

  app.get('/api/v1/tablet/exceptions', async (request) => {
    const user = request.auth!.user;
    const query = listQuerySchema.parse(request.query);
    const where = listWhere(user.role, user.id, query.search);

    const [total, rows] = await Promise.all([
      prisma.exceptionReport.count({ where }),
      prisma.exceptionReport.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
        select: exceptionSelect,
      }),
    ]);

    return {
      data: rows.map(serialize),
      meta: { page: query.page, pageSize: query.pageSize, total },
    };
  });

  app.get('/api/v1/tablet/exceptions/:id', async (request) => {
    const user = request.auth!.user;
    const { id } = z.object({ id: uuidSchema }).parse(request.params);
    const row = await prisma.exceptionReport.findFirst({
      where: {
        id,
        ...(user.role === 'ADMIN' ? {} : { reporterId: user.id }),
      },
      select: exceptionSelect,
    });
    if (!row) throw notFound('异常上报不存在');
    return { data: serialize(row) };
  });
};
