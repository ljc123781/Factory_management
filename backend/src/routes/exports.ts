import ExcelJS from 'exceljs';
import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import { prisma } from '../common/db.js';
import { notFound } from '../common/errors.js';
import { requireRole } from '../auth/guards.js';
import { ORDER_STATUS_LABELS } from '../orders/state.js';
import { multiplyCents, sumCents } from '../common/money.js';

/**
 * T28 (R19 M) — real-data exports.
 *
 * Only orders are in M scope. The export deliberately reuses the list filters
 * and reads all matching rows in one query, so the file is a snapshot of that
 * read rather than a page-by-page accumulation. Empty results keep the header
 * row and never include sample data.
 */

const statusValues = [
  'PENDING_PURCHASE',
  'PURCHASING',
  'IN_PRODUCTION',
  'PENDING_QC',
  'QC_DONE',
  'PACKING',
  'SHIPPING',
  'COMPLETED',
] as const;

const exportQuerySchema = z.object({
  search: z.string().trim().max(100).optional(),
  status: z.enum(statusValues).optional(),
});

const dateFormatter = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Shanghai',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

const dateTimeFormatter = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Shanghai',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hourCycle: 'h23',
});

function partsOf(formatter: Intl.DateTimeFormat, value: Date): Record<string, string> {
  return Object.fromEntries(
    formatter
      .formatToParts(value)
      .filter((part) => part.type !== 'literal')
      .map((part) => [part.type, part.value]),
  );
}

function formatDate(value: Date): string {
  const parts = partsOf(dateFormatter, value);
  return `${parts.year}-${parts.month}-${parts.day}`;
}

function formatDateTime(value: Date): string {
  const parts = partsOf(dateTimeFormatter, value);
  return `${parts.year}-${parts.month}-${parts.day} ${parts.hour}:${parts.minute}`;
}

function fileStamp(value: Date): string {
  const parts = partsOf(dateTimeFormatter, value);
  return `${parts.year}${parts.month}${parts.day}-${parts.hour}${parts.minute}${parts.second ?? '00'}`;
}

const HEADERS = [
  '订单号',
  '客户编码',
  '客户名称',
  '交期',
  '状态',
  '产品编码',
  '产品名称',
  '规格',
  '数量',
  '单价（元）',
  '订单金额（元）',
  '创建时间',
] as const;

const COLUMN_WIDTHS = [22, 18, 26, 12, 10, 20, 26, 16, 10, 12, 16, 18] as const;

function productSummary(items: Array<{ productCode: string; productName: string; productSpec: string }>) {
  if (items.length === 0) return { code: '', name: '', spec: '' };
  if (items.length === 1) {
    const item = items[0]!;
    return { code: item.productCode, name: item.productName, spec: item.productSpec };
  }
  return {
    code: `${items.length} 项`,
    name: items.map((item) => item.productName).join('；'),
    spec: items.map((item) => item.productSpec).filter(Boolean).join('；'),
  };
}

export const exportRoutes: FastifyPluginAsync = async (app) => {
  app.get(
    '/api/v1/exports/:type',
    { preHandler: [requireRole('ADMIN')] },
    async (request, reply) => {
      const params = z.object({ type: z.string() }).parse(request.params);
      if (params.type !== 'orders') throw notFound('暂不支持该导出类型');

      const query = exportQuerySchema.parse(request.query);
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

      const orders = await prisma.order.findMany({
        where,
        include: { items: { orderBy: { createdAt: 'asc' } } },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      });

      const workbook = new ExcelJS.Workbook();
      workbook.creator = '工厂业务协同系统';
      workbook.created = new Date();
      workbook.modified = new Date();

      const sheet = workbook.addWorksheet('订单列表', {
        views: [{ state: 'frozen', ySplit: 1 }],
        pageSetup: { orientation: 'landscape', fitToPage: true, fitToWidth: 1, fitToHeight: 0 },
      });

      sheet.columns = HEADERS.map((header, index) => ({
        header,
        key: `col${index}`,
        width: COLUMN_WIDTHS[index],
      }));

      const header = sheet.getRow(1);
      header.height = 24;
      header.font = { bold: true, color: { argb: 'FFFFFFFF' } };
      header.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1D3A6E' } };
      header.alignment = { vertical: 'middle', horizontal: 'center' };
      HEADERS.forEach((_header, index) => {
        const cell = header.getCell(index + 1);
        cell.border = {
          bottom: { style: 'thin', color: { argb: 'FFBFBFBF' } },
        };
      });

      for (const order of orders) {
        const product = productSummary(order.items);
        const quantity = order.items.reduce((sum, item) => sum + item.quantity, 0);
        const amountCents = sumCents(
          order.items.map((item) => multiplyCents(item.unitPriceCents, item.quantity)),
        );
        const unitPriceCents = order.items.length === 1 ? order.items[0]!.unitPriceCents : null;

        const row = sheet.addRow([
          order.orderNo,
          order.customerCode,
          order.customerName,
          formatDate(order.dueDate),
          ORDER_STATUS_LABELS[order.status],
          product.code,
          product.name,
          product.spec,
          quantity,
          unitPriceCents === null ? null : unitPriceCents / 100,
          amountCents / 100,
          formatDateTime(order.createdAt),
        ]);
        row.getCell(9).numFmt = '#,##0';
        row.getCell(10).numFmt = '#,##0.00';
        row.getCell(11).numFmt = '#,##0.00';
        row.getCell(11).font = { bold: true };
        row.alignment = { vertical: 'middle' };
      }

      if (orders.length > 0) {
        sheet.autoFilter = {
          from: { row: 1, column: 1 },
          to: { row: 1, column: HEADERS.length },
        };
      }

      const buffer = await workbook.xlsx.writeBuffer();
      const fileName = `orders-${fileStamp(new Date())}.xlsx`;

      return reply
        .header(
          'content-type',
          'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        )
        .header('content-disposition', `attachment; filename="${fileName}"`)
        .header('cache-control', 'private, no-store')
        .header('pragma', 'no-cache')
        .header('x-content-type-options', 'nosniff')
        .send(Buffer.from(buffer));
    },
  );
};
