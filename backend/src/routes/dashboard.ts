import type { FastifyPluginAsync } from 'fastify';
import type { OrderStatus } from '@prisma/client';
import { prisma } from '../common/db.js';
import { authenticate, requireRole } from '../auth/guards.js';
import { ORDER_STATUS_LABELS } from '../orders/state.js';
import { computeProfit } from '../orders/profit.js';

const ORDER_STATUSES = Object.keys(ORDER_STATUS_LABELS) as OrderStatus[];

/**
 * Read-only dashboard aggregates (R21 M).
 *
 * Every number is derived from persisted business rows in one request. The M
 * dashboard has no owner/date filter, so its scope is explicitly "all orders";
 * the UI and contract must not present it as a filtered view. No efficiency or
 * capacity metric is derived because no labor-hour data exists.
 */
export const dashboardRoutes: FastifyPluginAsync = async (app) => {
  app.addHook('preHandler', authenticate);

  app.get(
    '/api/v1/dashboard/order-stats',
    { preHandler: [requireRole('ADMIN')] },
    async () => {
      const grouped = await prisma.order.groupBy({
        by: ['status'],
        _count: { _all: true },
      });
      const counts = new Map(grouped.map((row) => [row.status, row._count._all]));
      const byStatus = ORDER_STATUSES.map((status) => ({
        status,
        label: ORDER_STATUS_LABELS[status],
        count: counts.get(status) ?? 0,
      }));
      const totalOrders = byStatus.reduce((total, row) => total + row.count, 0);

      return {
        data: {
          scope: 'ALL_ORDERS',
          totalOrders,
          byStatus,
          calculatedAt: new Date().toISOString(),
        },
      };
    },
  );

  app.get(
    '/api/v1/dashboard/production-progress',
    { preHandler: [requireRole('ADMIN')] },
    async () => {
      const [totalTasks, grouped, taskQuantity, reportedQuantity] = await Promise.all([
        prisma.productionOrder.count(),
        prisma.productionOrder.groupBy({
          by: ['status'],
          _count: { _all: true },
        }),
        prisma.productionOrder.aggregate({ _sum: { quantity: true } }),
        prisma.productionFeedback.aggregate({ _sum: { quantity: true } }),
      ]);

      const statusCounts = { PENDING: 0, IN_PROGRESS: 0, COMPLETED: 0 };
      for (const row of grouped) statusCounts[row.status] = row._count._all;

      const dispatchedQuantity = taskQuantity._sum.quantity ?? 0;
      const completedQuantity = reportedQuantity._sum.quantity ?? 0;
      const progressBasisPoints =
        dispatchedQuantity === 0
          ? 0
          : Math.min(10_000, Math.round((completedQuantity * 10_000) / dispatchedQuantity));

      return {
        data: {
          totalTasks,
          statusCounts,
          dispatchedQuantity,
          reportedQuantity: completedQuantity,
          progressBasisPoints,
          progressPercent: progressBasisPoints / 100,
          calculatedAt: new Date().toISOString(),
          note: '按生产任务下发数量与实际报工数量汇总；无工时数据，不计算每小时产能。',
        },
      };
    },
  );

  app.get(
    '/api/v1/dashboard/profit-stats',
    { preHandler: [requireRole('ADMIN')] },
    async () => {
      const orders = await prisma.order.findMany({
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        select: {
          id: true,
          orderNo: true,
          status: true,
          createdAt: true,
          items: { select: { quantity: true, unitPriceCents: true } },
          purchaseOrders: {
            select: {
              items: { select: { quantity: true, unitPriceCents: true } },
            },
          },
          productionOrders: {
            select: {
              processUnitPriceCents: true,
              feedbacks: { select: { quantity: true } },
            },
          },
        },
      });

      const byOrder = orders.map((order) => {
        const salesCents = order.items.reduce(
          (total, item) => total + item.quantity * item.unitPriceCents,
          0,
        );
        const purchaseCents = order.purchaseOrders.reduce(
          (total, purchase) =>
            total +
            purchase.items.reduce(
              (purchaseTotal, item) => purchaseTotal + item.quantity * item.unitPriceCents,
              0,
            ),
          0,
        );
        const productionCents = order.productionOrders.reduce(
          (total, task) =>
            total +
            task.feedbacks.reduce(
              (feedbackTotal, feedback) =>
                feedbackTotal + feedback.quantity * task.processUnitPriceCents,
              0,
            ),
          0,
        );
        const profit = computeProfit({ salesCents, purchaseCents, productionCents });

        return {
          orderId: order.id,
          orderNo: order.orderNo,
          status: order.status,
          createdAt: order.createdAt,
          ...profit,
        };
      });

      const totals = byOrder.reduce(
        (total, row) => ({
          salesCents: total.salesCents + row.salesCents,
          purchaseCents: total.purchaseCents + row.purchaseCents,
          productionCents: total.productionCents + row.productionCents,
        }),
        { salesCents: 0, purchaseCents: 0, productionCents: 0 },
      );
      const profit = computeProfit(totals);

      return {
        data: {
          orderCount: byOrder.length,
          ...profit,
          byOrder,
          calculatedAt: new Date().toISOString(),
          disclaimer: '按订单、采购与生产反馈快照计算的订单毛利，不等同于最终财务利润。',
        },
      };
    },
  );
};
