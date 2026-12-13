import { access, rm } from 'node:fs/promises';
import path from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { prisma } from '../../src/common/db.js';
import { config } from '../../src/config.js';
import { seedIdentityData } from '../../src/auth/seed.js';
import { SESSION_COOKIE_NAME, createSession } from '../../src/auth/session.js';
import { resetDatabase, startTestServer, type TestServer } from './helper.js';
import { readJson, type ApiErrorBody, type DataBody } from './http.js';

interface AttachmentDto {
  id: string;
  orderId: string;
  originalName: string;
  mimeType: string;
  sizeBytes: number;
  downloadUrl: string;
  uploadedBy: { email: string };
}

interface AttachmentListBody {
  data: AttachmentDto[];
}

const PDF = Buffer.from('%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\ntrailer\n<<>>\n%%EOF\n');
const PNG = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  Buffer.from('fake-png-body'),
]);
const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.from('fake-jpeg-body')]);
const XLSX = Buffer.concat([
  Buffer.from([0x50, 0x4b, 0x03, 0x04]),
  Buffer.from('xl/workbook.xml[Content_Types].xml'),
]);
const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

let server: TestServer;
let adminCookie: string;
let logisticsCookie: string;
let orderId: string;
const writtenKeys = new Set<string>();

beforeAll(async () => {
  await rm(path.resolve(config.uploadDir), { recursive: true, force: true });
  server = await startTestServer();
});

afterAll(async () => {
  await server.close();
  await rm(path.resolve(config.uploadDir), { recursive: true, force: true });
});

beforeEach(async () => {
  await resetDatabase();
  await seedIdentityData(prisma);
  const admin = await prisma.adminUser.findUniqueOrThrow({ where: { email: 'admin@factory.local' } });
  const logistics = await prisma.adminUser.findUniqueOrThrow({ where: { email: 'logistics@factory.local' } });
  adminCookie = `${SESSION_COOKIE_NAME}=${(await createSession(admin.id)).token}`;
  logisticsCookie = `${SESSION_COOKIE_NAME}=${(await createSession(logistics.id)).token}`;

  const customer = await prisma.customer.create({
    data: { code: 'A24-CUS-001', name: 'A24 附件客户' },
  });
  const part = await prisma.part.create({
    data: { code: 'A24-PART-001', name: 'A24 附件产品', spec: '附件规格' },
  });
  const order = await prisma.order.create({
    data: {
      orderNo: `ORD-A24-${Date.now()}`,
      customerId: customer.id,
      customerCode: customer.code,
      customerName: customer.name,
      dueDate: new Date('2026-12-31T00:00:00+08:00'),
      createdById: admin.id,
      items: {
        create: {
          partId: part.id,
          productCode: 'A24-FG-001',
          productName: 'A24 附件成品',
          productSpec: '成品规格',
          quantity: 10,
          unitPriceCents: 1_000,
        },
      },
    },
  });
  orderId = order.id;
});

function multipart(name: string, mime: string, body: Buffer): FormData {
  const form = new FormData();
  form.append('file', new Blob([new Uint8Array(body)], { type: mime }), name);
  return form;
}

/**
 * FormData/File normalizes the filename to its basename, so a browser cannot
 * prove server-side traversal handling. This helper sends the raw header.
 */
function rawMultipart(name: string, mime: string, body: Buffer): { body: Buffer; contentType: string } {
  const boundary = `----a24-${Date.now()}-${Math.random().toString(16).slice(2)}`;
  const head = Buffer.from(
    `--${boundary}\r\n` +
      `Content-Disposition: form-data; name="file"; filename="${name}"\r\n` +
      `Content-Type: ${mime}\r\n\r\n`,
  );
  return {
    body: Buffer.concat([head, body, Buffer.from(`\r\n--${boundary}--\r\n`)]),
    contentType: `multipart/form-data; boundary=${boundary}`,
  };
}

async function upload(form: FormData, cookie = adminCookie) {
  return fetch(`${server.baseUrl}/api/v1/orders/${orderId}/attachments`, {
    method: 'POST',
    headers: { cookie },
    body: form,
  });
}

async function uploadRaw(raw: { body: Buffer; contentType: string }, cookie = adminCookie) {
  return fetch(`${server.baseUrl}/api/v1/orders/${orderId}/attachments`, {
    method: 'POST',
    headers: { cookie, 'content-type': raw.contentType },
    body: raw.body,
  });
}

async function list(cookie = adminCookie) {
  return fetch(`${server.baseUrl}/api/v1/orders/${orderId}/attachments`, { headers: { cookie } });
}

describe('T27 order attachments', () => {
  it('uploads a PDF, lists and downloads the exact bytes, and audits the upload', async () => {
    const response = await upload(multipart('验收单.pdf', 'application/pdf', PDF));
    expect(response.status).toBe(201);
    const body = await readJson<DataBody<AttachmentDto>>(response);
    expect(body.data).toMatchObject({
      orderId,
      originalName: '验收单.pdf',
      mimeType: 'application/pdf',
      sizeBytes: PDF.length,
      uploadedBy: { email: 'admin@factory.local' },
    });
    expect(body.data.downloadUrl).toBe(`/api/v1/orders/${orderId}/attachments/${body.data.id}/download`);
    const stored = await prisma.orderAttachment.findUniqueOrThrow({ where: { id: body.data.id } });
    writtenKeys.add(stored.storageKey);
    expect(stored.storageKey).toMatch(new RegExp(`^orders/${orderId}/[0-9a-f-]+\\.pdf$`));
    expect(stored.originalName).not.toContain(stored.storageKey);

    const listed = await readJson<AttachmentListBody>(await list());
    expect(listed.data).toHaveLength(1);
    expect(listed.data[0]!.id).toBe(body.data.id);

    const meta = await fetch(
      `${server.baseUrl}/api/v1/orders/${orderId}/attachments/${body.data.id}`,
      { headers: { cookie: adminCookie } },
    );
    expect(meta.status).toBe(200);

    const download = await fetch(
      `${server.baseUrl}/api/v1/orders/${orderId}/attachments/${body.data.id}/download`,
      { headers: { cookie: adminCookie } },
    );
    expect(download.status).toBe(200);
    expect(download.headers.get('content-type')).toContain('application/pdf');
    expect(download.headers.get('content-disposition')).toContain("filename*=UTF-8''");
    expect(download.headers.get('x-content-type-options')).toBe('nosniff');
    expect(Buffer.from(await download.arrayBuffer())).toEqual(PDF);

    const audit = await prisma.auditLog.findFirstOrThrow({
      where: { action: 'ATTACHMENT_UPLOAD', resourceId: body.data.id },
    });
    expect(audit.result).toBe('SUCCESS');
  });

  it('accepts png, jpeg and xlsx magic without parsing them', async () => {
    const cases: Array<[string, string, Buffer]> = [
      ['照片.png', 'image/png', PNG],
      ['照片.jpg', 'image/jpeg', JPEG],
      ['台账.xlsx', XLSX_MIME, XLSX],
    ];
    for (const [name, mime, body] of cases) {
      const response = await upload(multipart(name, mime, body));
      expect(response.status, name).toBe(201);
      const created = await readJson<DataBody<AttachmentDto>>(response);
      const stored = await prisma.orderAttachment.findUniqueOrThrow({ where: { id: created.data.id } });
      writtenKeys.add(stored.storageKey);
    }
    const listed = await readJson<AttachmentListBody>(await list());
    expect(listed.data).toHaveLength(3);
  });

  it('rejects unsupported extensions, MIME spoofing and content spoofing without metadata', async () => {
    const exe = await upload(multipart('setup.exe', 'application/octet-stream', Buffer.from('MZ fake')));
    expect(exe.status).toBe(415);
    expect((await readJson<ApiErrorBody>(exe)).error.code).toBe('UNSUPPORTED_FILE_TYPE');

    const mime = await upload(multipart('fake.pdf', 'image/png', PDF));
    expect(mime.status).toBe(415);
    expect((await readJson<ApiErrorBody>(mime)).error.code).toBe('MIME_MISMATCH');

    const magic = await upload(multipart('renamed.pdf', 'application/pdf', PNG));
    expect(magic.status).toBe(415);
    expect((await readJson<ApiErrorBody>(magic)).error.code).toBe('FILE_CONTENT_MISMATCH');

    const zip = await upload(multipart('generic.xlsx', XLSX_MIME, Buffer.from([0x50, 0x4b, 0x03, 0x04])));
    expect(zip.status).toBe(415);

    expect(await prisma.orderAttachment.count()).toBe(0);
    expect(await readJson<AttachmentListBody>(await list())).toMatchObject({ data: [] });
  });

  it('rejects path traversal names and oversized files without leaving rows', async () => {
    const traversal = await uploadRaw(rawMultipart('../escape.pdf', 'application/pdf', PDF));
    expect(traversal.status).toBe(400);
    expect((await readJson<ApiErrorBody>(traversal)).error.code).toBe('INVALID_FILE_NAME');

    const backslash = await uploadRaw(rawMultipart('..\\escape.pdf', 'application/pdf', PDF));
    expect(backslash.status).toBe(400);

    const oversized = await upload(
      multipart('large.pdf', 'application/pdf', Buffer.alloc(config.maxUploadBytes + 1, 0x41)),
    );
    expect(oversized.status).toBe(413);
    expect(await prisma.orderAttachment.count()).toBe(0);
  });

  it('denies site roles and hides attachments belonging to another order', async () => {
    expect((await upload(multipart('denied.pdf', 'application/pdf', PDF), logisticsCookie)).status).toBe(403);
    expect((await list(logisticsCookie)).status).toBe(403);

    const created = await readJson<DataBody<AttachmentDto>>(await upload(multipart('mine.pdf', 'application/pdf', PDF)));
    writtenKeys.add(
      (await prisma.orderAttachment.findUniqueOrThrow({ where: { id: created.data.id } })).storageKey,
    );

    const otherCustomer = await prisma.customer.create({
      data: { code: 'A24-CUS-OTHER', name: 'A24 另一客户' },
    });
    const admin = await prisma.adminUser.findUniqueOrThrow({ where: { email: 'admin@factory.local' } });
    const part = await prisma.part.create({ data: { code: 'A24-PART-OTHER', name: 'A24 另一产品', spec: '规格' } });
    const other = await prisma.order.create({
      data: {
        orderNo: `ORD-A24-OTHER-${Date.now()}`,
        customerId: otherCustomer.id,
        customerCode: otherCustomer.code,
        customerName: otherCustomer.name,
        dueDate: new Date('2026-12-31T00:00:00+08:00'),
        createdById: admin.id,
        items: {
          create: {
            partId: part.id,
            productCode: 'A24-FG-OTHER',
            productName: '另一成品',
            productSpec: '规格',
            quantity: 1,
            unitPriceCents: 100,
          },
        },
      },
    });

    const wrongOrder = await fetch(
      `${server.baseUrl}/api/v1/orders/${other.id}/attachments/${created.data.id}/download`,
      { headers: { cookie: adminCookie } },
    );
    expect(wrongOrder.status).toBe(404);

    const siteDownload = await fetch(
      `${server.baseUrl}/api/v1/orders/${orderId}/attachments/${created.data.id}/download`,
      { headers: { cookie: logisticsCookie } },
    );
    expect(siteDownload.status).toBe(403);
  });

  it('soft-deletes with audit, hides the row and blocks downloads while keeping the archive file', async () => {
    const created = await readJson<DataBody<AttachmentDto>>(await upload(multipart('可删除.pdf', 'application/pdf', PDF)));
    const stored = await prisma.orderAttachment.findUniqueOrThrow({ where: { id: created.data.id } });
    writtenKeys.add(stored.storageKey);

    const response = await fetch(
      `${server.baseUrl}/api/v1/orders/${orderId}/attachments/${created.data.id}`,
      { method: 'DELETE', headers: { cookie: adminCookie } },
    );
    expect(response.status).toBe(200);
    const deleted = await prisma.orderAttachment.findUniqueOrThrow({ where: { id: created.data.id } });
    expect(deleted.deletedAt).not.toBeNull();
    expect(deleted.deletedById).not.toBeNull();
    expect(await readJson<AttachmentListBody>(await list())).toMatchObject({ data: [] });

    const download = await fetch(
      `${server.baseUrl}/api/v1/orders/${orderId}/attachments/${created.data.id}/download`,
      { headers: { cookie: adminCookie } },
    );
    expect(download.status).toBe(404);
    await expect(access(path.resolve(config.uploadDir, stored.storageKey))).resolves.toBeUndefined();

    const audit = await prisma.auditLog.findFirstOrThrow({
      where: { action: 'ATTACHMENT_DELETE', resourceId: created.data.id },
    });
    expect(audit.result).toBe('SUCCESS');

    const repeat = await fetch(
      `${server.baseUrl}/api/v1/orders/${orderId}/attachments/${created.data.id}`,
      { method: 'DELETE', headers: { cookie: adminCookie } },
    );
    expect(repeat.status).toBe(404);
  });

  it('returns 404 for an unknown order and 401 without a session', async () => {
    const missing = await fetch(
      `${server.baseUrl}/api/v1/orders/00000000-0000-4000-8000-000000000000/attachments`,
      { headers: { cookie: adminCookie } },
    );
    expect(missing.status).toBe(404);

    const anonymous = await fetch(`${server.baseUrl}/api/v1/orders/${orderId}/attachments`);
    expect(anonymous.status).toBe(401);
  });
});
