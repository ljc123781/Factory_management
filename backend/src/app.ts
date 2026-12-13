import { randomUUID } from 'node:crypto';
import cookie from '@fastify/cookie';
import cors from '@fastify/cors';
import multipart from '@fastify/multipart';
import Fastify, { type FastifyInstance } from 'fastify';
import { ZodError } from 'zod';
import { config } from './config.js';
import { writeAudit } from './common/audit.js';
import { prisma } from './common/db.js';
import { AppError, registerErrorHandler } from './common/errors.js';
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
    reply.header('x-content-type-options', 'nosniff');
    reply.header('x-frame-options', 'DENY');
    reply.header('referrer-policy', 'no-referrer');
    reply.header('permissions-policy', 'camera=(), microphone=(), geolocation=()');
    reply.header('content-security-policy', "default-src 'none'; frame-ancestors 'none'; base-uri 'none'");
    if (config.isProduction) {
      reply.header('strict-transport-security', 'max-age=31536000; includeSubDomains');
    }
  });

  // Failed writes roll back the audit row written inside their transaction.
  // Record a durable failure row outside that transaction instead. Only the
  // route, actor and error code are stored; request bodies may contain secrets.
  const mutatingMethods = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);
  app.addHook('onError', async (request, _reply, error) => {
    if (!mutatingMethods.has(request.method)) return;

    const statusCode =
      error instanceof ZodError
        ? 400
        : error instanceof AppError
          ? error.statusCode
          : typeof (error as { statusCode?: unknown }).statusCode === 'number'
            ? ((error as { statusCode: number }).statusCode)
            : 500;
    const errorCode =
      error instanceof AppError
        ? error.code
        : error instanceof ZodError
          ? 'VALIDATION_ERROR'
          : statusCode === 413
            ? 'PAYLOAD_TOO_LARGE'
            : statusCode === 415
              ? 'UNSUPPORTED_MEDIA_TYPE'
              : statusCode >= 400 && statusCode < 500
                ? 'BAD_REQUEST'
                : 'INTERNAL_ERROR';
    const path = request.url.split('?')[0] ?? request.url;

    try {
      await writeAudit(prisma, {
        actorId: request.auth?.user.id ?? null,
        action: `${request.method.toLowerCase()}.failed`,
        resourceType: 'HttpRequest',
        resourceId: path,
        requestId: request.id,
        result: 'FAILURE',
        metadata: { method: request.method, path, statusCode, errorCode },
        ip: request.ip,
      });
    } catch (auditError) {
      request.log.error({ err: auditError, requestId: request.id }, 'failed to write failure audit');
    }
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
