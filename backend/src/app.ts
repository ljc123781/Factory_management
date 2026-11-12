import { randomUUID } from 'node:crypto';
import cookie from '@fastify/cookie';
import cors from '@fastify/cors';
import multipart from '@fastify/multipart';
import Fastify, { type FastifyInstance } from 'fastify';
import { config } from './config.js';
import { prisma } from './common/db.js';
import { registerErrorHandler } from './common/errors.js';
import { authRoutes } from './routes/auth.js';
import { masterDataRoutes } from './routes/master-data.js';
import { orderRoutes } from './routes/orders.js';
import { purchaseRoutes } from './routes/purchases.js';
import { arrivalRoutes } from './routes/arrivals.js';
import { productionRoutes } from './routes/production.js';
import { inspectionRoutes } from './routes/inspections.js';
import { packingRoutes } from './routes/packings.js';
import { shipmentRoutes } from './routes/shipments.js';
import { inventoryRoutes } from './routes/inventory.js';
import { attachmentRoutes } from './routes/attachments.js';
import { exportRoutes } from './routes/exports.js';
import { notificationRoutes } from './routes/notifications.js';
import { dashboardRoutes } from './routes/dashboard.js';
import { exceptionRoutes } from './routes/exceptions.js';

export interface BuildAppOptions {
  logger?: boolean;
}

export function buildApp(options: BuildAppOptions = {}): FastifyInstance {
  const app = Fastify({
    logger: options.logger ?? true,
    genReqId: (request) => {
      const header = request.headers['x-request-id'];
      return typeof header === 'string' && header.length > 0 && header.length <= 128 ? header : randomUUID();
    },
  });

  app.register(cookie, { secret: config.sessionSecret });
  app.register(cors, {
    origin: config.corsOrigins,
    credentials: true,
  });
  app.register(multipart, {
    // Keep the client-supplied path so the route can explicitly reject traversal
    // instead of silently normalizing it to a basename.
    preservePath: true,
    limits: { fileSize: config.maxUploadBytes, files: 1 },
  });

  app.addHook('onSend', async (request, reply) => {
    reply.header('x-request-id', request.id);
  });

  registerErrorHandler(app);
  app.register(authRoutes);
  app.register(masterDataRoutes);
  app.register(orderRoutes);
  app.register(purchaseRoutes);
  app.register(arrivalRoutes);
  app.register(productionRoutes);
  app.register(inspectionRoutes);
  app.register(packingRoutes);
  app.register(shipmentRoutes);
  app.register(inventoryRoutes);
  app.register(attachmentRoutes);
  app.register(exportRoutes);
  app.register(notificationRoutes);
  app.register(dashboardRoutes);
  app.register(exceptionRoutes);

  app.get('/api/v1/health', async () => ({
    status: 'ok',
    version: '0.1.0',
    uptimeSeconds: Math.round(process.uptime()),
  }));

  app.get('/api/v1/ready', async (_request, reply) => {
    try {
      await prisma.$queryRaw`SELECT 1`;
      return { status: 'ready', database: 'up' };
    } catch {
      return reply.code(503).send({ status: 'not_ready', database: 'down' });
    }
  });

  app.addHook('onClose', async () => {
    await prisma.$disconnect();
  });

  return app;
}
