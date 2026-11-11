import { randomUUID } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { access, mkdir, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { MultipartFile } from '@fastify/multipart';
import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import { writeAudit } from '../common/audit.js';
import { prisma } from '../common/db.js';
import { AppError, badRequest, notFound } from '../common/errors.js';
import { requireRole } from '../auth/guards.js';
import { config } from '../config.js';

const uuidSchema = z.string().uuid('ID 不合法');

/** M version: one class of order documents, with strict extension+MIME+magic. */
const ALLOWED = new Map<string, string>([
  ['.pdf', 'application/pdf'],
  ['.png', 'image/png'],
  ['.jpg', 'image/jpeg'],
  ['.jpeg', 'image/jpeg'],
  ['.xlsx', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'],
]);

const MIME_ALIASES = new Map<string, string>([
  ['image/jpg', 'image/jpeg'],
  ['application/x-pdf', 'application/pdf'],
]);

function normalizeMime(raw: string): string {
  const mime = raw.split(';', 1)[0]!.trim().toLowerCase();
  return MIME_ALIASES.get(mime) ?? mime;
}

function hasPdfMagic(buffer: Buffer): boolean {
  return buffer.subarray(0, 5).toString('latin1') === '%PDF-';
}

function hasPngMagic(buffer: Buffer): boolean {
  return buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
}

function hasJpegMagic(buffer: Buffer): boolean {
  return buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;
}

function hasXlsxMagic(buffer: Buffer): boolean {
  if (buffer.length < 4 || buffer[0] !== 0x50 || buffer[1] !== 0x4b || buffer[2] !== 0x03 || buffer[3] !== 0x04) {
    return false;
  }
  // A ZIP header alone is not enough: require the workbook/content-type entries
  // that every real .xlsx contains. Contents are never parsed or executed.
  return (
    buffer.includes(Buffer.from('[Content_Types].xml')) &&
    (buffer.includes(Buffer.from('xl/workbook.xml')) || buffer.includes(Buffer.from('xl/workbook.bin')))
  );
}

function matchesMagic(buffer: Buffer, mime: string): boolean {
  switch (mime) {
    case 'application/pdf':
      return hasPdfMagic(buffer);
    case 'image/png':
      return hasPngMagic(buffer);
    case 'image/jpeg':
      return hasJpegMagic(buffer);
    case 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet':
      return hasXlsxMagic(buffer);
    default:
      return false;
  }
}

/** Reject separators, traversal, control characters and overlong names. */
function safeOriginalName(raw: string | undefined): string {
  if (!raw || raw.length === 0) throw badRequest('INVALID_FILE_NAME', '文件名不能为空');
  const name = raw.normalize('NFC');
  if (name.length > 200) throw badRequest('INVALID_FILE_NAME', '文件名过长（最多 200 字符）');
  if (name === '.' || name === '..' || name.includes('..')) {
    throw badRequest('INVALID_FILE_NAME', '文件名不能包含路径穿越片段');
  }
  if (/[\\/\u0000-\u001f\u007f]/.test(name)) {
    throw badRequest('INVALID_FILE_NAME', '文件名不能包含路径分隔符或控制字符');
  }
  if (path.basename(name) !== name) throw badRequest('INVALID_FILE_NAME', '文件名不合法');
  return name;
}

function storagePath(storageKey: string): string {
  const root = path.resolve(config.uploadDir);
  const absolute = path.resolve(root, storageKey);
  if (absolute !== root && !absolute.startsWith(root + path.sep)) {
    throw new AppError('INVALID_STORAGE_PATH', 500, '附件存储路径不合法');
  }
  return absolute;
}

function contentDisposition(name: string): string {
  const ascii = name.replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_');
  return `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(name)}`;
}

function serialize(attachment: {
  id: string;
  orderId: string;
  originalName: string;
  mimeType: string;
  extension: string;
  sizeBytes: number;
  createdAt: Date;
  uploadedBy?: { id: string; name: string; email: string } | null;
}) {
  return {
    id: attachment.id,
    orderId: attachment.orderId,
    originalName: attachment.originalName,
    mimeType: attachment.mimeType,
    extension: attachment.extension,
    sizeBytes: attachment.sizeBytes,
    createdAt: attachment.createdAt,
    uploadedBy: attachment.uploadedBy ?? null,
    downloadUrl: `/api/v1/orders/${attachment.orderId}/attachments/${attachment.id}/download`,
  };
}

export const attachmentRoutes: FastifyPluginAsync = async (app) => {
  app.post(
    '/api/v1/orders/:orderId/attachments',
    { preHandler: [requireRole('ADMIN')] },
    async (request, reply) => {
      const { orderId } = z.object({ orderId: uuidSchema }).parse(request.params);
      const order = await prisma.order.findUnique({ where: { id: orderId }, select: { id: true } });
      if (!order) throw notFound('订单不存在');

      let part: MultipartFile | undefined;
      try {
        part = await request.file();
      } catch (error) {
        if ((error as { code?: string }).code === 'FST_REQ_FILE_TOO_LARGE') {
          throw new AppError('FILE_TOO_LARGE', 413, `附件不能超过 ${config.maxUploadBytes} 字节`);
        }
        throw new AppError('UNSUPPORTED_MEDIA_TYPE', 415, '请求必须为 multipart/form-data，字段名 file');
      }
      if (!part) throw badRequest('FILE_REQUIRED', '请选择要上传的附件');
      if (part.fieldname !== 'file') throw badRequest('FILE_FIELD_INVALID', '文件字段名必须为 file');

      let buffer: Buffer;
      try {
        buffer = await part.toBuffer();
      } catch (error) {
        if ((error as { code?: string }).code === 'FST_REQ_FILE_TOO_LARGE') {
          throw new AppError('FILE_TOO_LARGE', 413, `附件不能超过 ${config.maxUploadBytes} 字节`);
        }
        throw error;
      }
      if (part.file.truncated || buffer.length > config.maxUploadBytes) {
        throw new AppError('FILE_TOO_LARGE', 413, `附件不能超过 ${config.maxUploadBytes} 字节`);
      }
      if (buffer.length === 0) throw badRequest('FILE_EMPTY', '附件不能为空');

      const originalName = safeOriginalName(part.filename);
      const extension = path.extname(originalName).toLowerCase();
      const mimeType = ALLOWED.get(extension);
      if (!mimeType) {
        throw new AppError('UNSUPPORTED_FILE_TYPE', 415, '仅允许 pdf、png、jpg/jpeg、xlsx 文件');
      }
      if (normalizeMime(part.mimetype) !== mimeType) {
        throw new AppError('MIME_MISMATCH', 415, '文件类型与扩展名不一致');
      }
      if (!matchesMagic(buffer, mimeType)) {
        throw new AppError('FILE_CONTENT_MISMATCH', 415, '文件内容与声明的类型不一致');
      }

      const storageKey = `orders/${orderId}/${randomUUID()}${extension}`;
      const absolute = storagePath(storageKey);
      await mkdir(path.dirname(absolute), { recursive: true });
      try {
        await writeFile(absolute, buffer, { flag: 'wx' });
      } catch (error) {
        request.log.error({ err: error }, 'failed to persist attachment file');
        throw new AppError('ATTACHMENT_WRITE_FAILED', 500, '附件保存失败，请重试');
      }

      try {
        const record = await prisma.$transaction(async (tx) => {
          const created = await tx.orderAttachment.create({
            data: {
              orderId,
              originalName,
              storageKey,
              mimeType,
              extension,
              sizeBytes: buffer.length,
              uploadedById: request.auth!.user.id,
            },
            include: { uploadedBy: { select: { id: true, name: true, email: true } } },
          });
          await writeAudit(tx, {
            actorId: request.auth!.user.id,
            action: 'ATTACHMENT_UPLOAD',
            resourceType: 'OrderAttachment',
            resourceId: created.id,
            requestId: request.id,
            result: 'SUCCESS',
            after: {
              orderId,
              originalName,
              mimeType,
              sizeBytes: buffer.length,
              storageKey,
            },
            ip: request.ip,
          });
          return created;
        });
        return reply.code(201).send({ data: serialize(record), requestId: request.id });
      } catch (error) {
        await unlink(absolute).catch(() => undefined);
        throw error;
      }
    },
  );

  app.get(
    '/api/v1/orders/:orderId/attachments',
    { preHandler: [requireRole('ADMIN')] },
    async (request) => {
      const { orderId } = z.object({ orderId: uuidSchema }).parse(request.params);
      const order = await prisma.order.findUnique({ where: { id: orderId }, select: { id: true } });
      if (!order) throw notFound('订单不存在');
      const rows = await prisma.orderAttachment.findMany({
        where: { orderId, deletedAt: null },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        include: { uploadedBy: { select: { id: true, name: true, email: true } } },
      });
      return { data: rows.map(serialize), requestId: request.id };
    },
  );

  app.get(
    '/api/v1/orders/:orderId/attachments/:attachmentId',
    { preHandler: [requireRole('ADMIN')] },
    async (request) => {
      const params = z
        .object({ orderId: uuidSchema, attachmentId: uuidSchema })
        .parse(request.params);
      const row = await prisma.orderAttachment.findFirst({
        where: { id: params.attachmentId, orderId: params.orderId, deletedAt: null },
        include: { uploadedBy: { select: { id: true, name: true, email: true } } },
      });
      if (!row) throw notFound('附件不存在');
      return { data: serialize(row), requestId: request.id };
    },
  );

  app.get(
    '/api/v1/orders/:orderId/attachments/:attachmentId/download',
    { preHandler: [requireRole('ADMIN')] },
    async (request, reply) => {
      const params = z
        .object({ orderId: uuidSchema, attachmentId: uuidSchema })
        .parse(request.params);
      const row = await prisma.orderAttachment.findFirst({
        where: { id: params.attachmentId, orderId: params.orderId, deletedAt: null },
      });
      if (!row) throw notFound('附件不存在');
      const absolute = storagePath(row.storageKey);
      try {
        await access(absolute);
      } catch {
        request.log.error({ attachmentId: row.id }, 'attachment file missing on disk');
        throw notFound('附件文件不存在');
      }
      return reply
        .type(row.mimeType)
        .header('content-disposition', contentDisposition(row.originalName))
        .header('content-length', String(row.sizeBytes))
        .header('x-content-type-options', 'nosniff')
        .header('cache-control', 'private, no-store')
        .send(createReadStream(absolute));
    },
  );

  app.delete(
    '/api/v1/orders/:orderId/attachments/:attachmentId',
    { preHandler: [requireRole('ADMIN')] },
    async (request) => {
      const params = z
        .object({ orderId: uuidSchema, attachmentId: uuidSchema })
        .parse(request.params);
      const existing = await prisma.orderAttachment.findFirst({
        where: { id: params.attachmentId, orderId: params.orderId, deletedAt: null },
      });
      if (!existing) throw notFound('附件不存在');
      const deletedAt = new Date();
      await prisma.$transaction(async (tx) => {
        await tx.orderAttachment.update({
          where: { id: existing.id },
          data: { deletedAt, deletedById: request.auth!.user.id },
        });
        await writeAudit(tx, {
          actorId: request.auth!.user.id,
          action: 'ATTACHMENT_DELETE',
          resourceType: 'OrderAttachment',
          resourceId: existing.id,
          requestId: request.id,
          result: 'SUCCESS',
          before: {
            orderId: existing.orderId,
            originalName: existing.originalName,
            mimeType: existing.mimeType,
            sizeBytes: existing.sizeBytes,
          },
          after: { deletedAt: deletedAt.toISOString() },
          ip: request.ip,
        });
      });
      return { data: { id: existing.id, deletedAt }, requestId: request.id };
    },
  );
};
