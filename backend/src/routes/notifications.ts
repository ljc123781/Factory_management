import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import { writeAudit } from '../common/audit.js';
import { prisma } from '../common/db.js';
import { notFound } from '../common/errors.js';
import { authenticate, requireRole } from '../auth/guards.js';

/**
 * Persistent administrator notifications (R20 M).
 *
 * A notification is created in the same transaction as its OrderEvent. The
 * recipient/event unique key is the deduplication boundary; marking read only
 * ever affects the current recipient's row.
 */

const uuidSchema = z.string().uuid('ID 不合法');

const listQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
  unreadOnly: z.enum(['true', 'false']).optional(),
});

const notificationSelect = {
  id: true,
  type: true,
  title: true,
  body: true,
  orderId: true,
  readAt: true,
  createdAt: true,
  order: { select: { orderNo: true } },
} as const;

function serialize(row: {
  id: string;
  type: string;
  title: string;
  body: string;
  orderId: string;
  readAt: Date | null;
  createdAt: Date;
  order: { orderNo: string };
}) {
  return {
    id: row.id,
    type: row.type,
    title: row.title,
    body: row.body,
    orderId: row.orderId,
    orderNo: row.order.orderNo,
    readAt: row.readAt,
    createdAt: row.createdAt,
  };
}

export const notificationRoutes: FastifyPluginAsync = async (app) => {
  app.addHook('preHandler', authenticate);

  app.get('/api/v1/notifications', { preHandler: [requireRole('ADMIN')] }, async (request) => {
    const query = listQuerySchema.parse(request.query);
    const recipientId = request.auth!.user.id;
    const unreadOnly = query.unreadOnly === 'true';
    const where = {
      recipientId,
      ...(unreadOnly ? { readAt: null } : {}),
    };

    const [total, rows, unreadCount] = await Promise.all([
      prisma.notification.count({ where }),
      prisma.notification.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
        select: notificationSelect,
      }),
      prisma.notification.count({ where: { recipientId, readAt: null } }),
    ]);

    return {
      data: rows.map(serialize),
      meta: {
        page: query.page,
        pageSize: query.pageSize,
        total,
        unreadCount,
      },
    };
  });

  app.get('/api/v1/notifications/unread-count', { preHandler: [requireRole('ADMIN')] }, async (request) => {
    const unreadCount = await prisma.notification.count({
      where: { recipientId: request.auth!.user.id, readAt: null },
    });
    return { data: { unreadCount } };
  });

  app.post('/api/v1/notifications/:id/read', { preHandler: [requireRole('ADMIN')] }, async (request) => {
    const { id } = z.object({ id: uuidSchema }).parse(request.params);
    const recipientId = request.auth!.user.id;

    const result = await prisma.$transaction(async (tx) => {
      const existing = await tx.notification.findFirst({
        where: { id, recipientId },
        select: notificationSelect,
      });
      if (!existing) throw notFound('通知不存在');

      if (!existing.readAt) {
        const readAt = new Date();
        await tx.notification.update({ where: { id }, data: { readAt } });
        await writeAudit(tx, {
          actorId: recipientId,
          action: 'notification.read',
          resourceType: 'Notification',
          resourceId: id,
          requestId: request.id,
          result: 'SUCCESS',
          before: { readAt: null },
          after: { readAt },
          ip: request.ip,
        });
        return {
          row: { ...existing, readAt },
          unreadCount: await tx.notification.count({ where: { recipientId, readAt: null } }),
        };
      }

      return {
        row: existing,
        unreadCount: await tx.notification.count({ where: { recipientId, readAt: null } }),
      };
    });

    return { data: serialize(result.row), meta: { unreadCount: result.unreadCount } };
  });
};
