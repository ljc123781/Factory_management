import type { FastifyError, FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { ZodError } from 'zod';
import { MoneyRangeError } from './money.js';

export class AppError extends Error {
  constructor(
    public readonly code: string,
    public readonly statusCode: number,
    message: string,
    public readonly details?: unknown,
  ) {
    super(message);
    this.name = 'AppError';
  }
}

export const badRequest = (code: string, message: string, details?: unknown) =>
  new AppError(code, 400, message, details);

export const unauthorized = (message = '请先登录') => new AppError('UNAUTHENTICATED', 401, message);

export const forbidden = (message = '没有权限执行此操作') => new AppError('FORBIDDEN', 403, message);

export const notFound = (message = '资源不存在') => new AppError('NOT_FOUND', 404, message);

export const conflict = (code: string, message: string, details?: unknown) =>
  new AppError(code, 409, message, details);

export const validationError = (details: unknown) =>
  new AppError('VALIDATION_ERROR', 400, '请求参数不合法', details);

export function errorPayload(code: string, message: string, requestId: string, details?: unknown) {
  return {
    error: {
      code,
      message,
      ...(details === undefined ? {} : { details }),
    },
    requestId,
  };
}

export function registerErrorHandler(app: FastifyInstance): void {
  app.setErrorHandler((error: FastifyError | AppError | ZodError, request: FastifyRequest, reply: FastifyReply) => {
    const requestId = request.id;

    if (error instanceof ZodError) {
      return reply.code(400).send(
        errorPayload(
          'VALIDATION_ERROR',
          '请求参数不合法',
          requestId,
          error.issues.map((issue) => ({ path: issue.path.join('.'), message: issue.message })),
        ),
      );
    }

    if (error instanceof AppError) {
      return reply.code(error.statusCode).send(errorPayload(error.code, error.message, requestId, error.details));
    }

    if (error instanceof MoneyRangeError) {
      return reply
        .code(400)
        .send(errorPayload('AMOUNT_OVERFLOW', '金额或数量超出安全范围，请拆分业务单据', requestId));
    }

    // Fastify's own client errors (bad JSON, payload too large, etc.).
    const fastifyStatus = (error as FastifyError).statusCode;
    const statusCode: number = typeof fastifyStatus === 'number' ? fastifyStatus : 500;
    if (statusCode >= 400 && statusCode < 500) {
      const code = statusCode === 413 ? 'PAYLOAD_TOO_LARGE' : statusCode === 415 ? 'UNSUPPORTED_MEDIA_TYPE' : 'BAD_REQUEST';
      return reply.code(statusCode).send(errorPayload(code, '请求无法处理', requestId));
    }

    request.log.error({ err: error }, 'unhandled error');
    // Never leak SQL, stack traces, file paths or secrets to clients.
    return reply.code(500).send(errorPayload('INTERNAL_ERROR', '服务器内部错误，请稍后重试', requestId));
  });

  app.setNotFoundHandler((request, reply) => {
    reply.code(404).send(errorPayload('ROUTE_NOT_FOUND', '接口不存在', request.id));
  });
}
