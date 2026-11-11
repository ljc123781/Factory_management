import { createRequire } from 'node:module';
import { writeFile } from 'node:fs/promises';
import path from 'node:path';

const requireFromBackend = createRequire(new URL('../../../backend/package.json', import.meta.url));
const ExcelJS = requireFromBackend('exceljs');

const BASE = 'http://127.0.0.1:3000';
const EVIDENCE = path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'));
const PAGE_SIZE = 100;

const checks = {};
const details = {};

function check(name, ok, detail) {
  checks[name] = Boolean(ok);
  if (detail !== undefined) details[name] = detail;
}

async function request(url, init = {}, attempts = 3) {
  let lastError;
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    try {
      return await fetch(url, init);
    } catch (error) {
      lastError = error;
      await new Promise((resolve) => setTimeout(resolve, 400 * attempt));
    }
  }
  throw lastError;
}

async function login(email, password = 'Factory123!') {
  const response = await request(`${BASE}/api/v1/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email, password }),
  });
  if (!response.ok) throw new Error(`login ${email} failed: ${response.status}`);
  const setCookie = response.headers.getSetCookie?.()[0] ?? response.headers.get('set-cookie');
  if (!setCookie) throw new Error(`login ${email} did not return a session cookie`);
  return setCookie.split(';')[0];
}

async function listAll(cookie, params = {}) {
  const rows = [];
  let page = 1;
  let total = 0;
  for (;;) {
    const query = new URLSearchParams({ page: String(page), pageSize: String(PAGE_SIZE), ...params });
    const response = await request(`${BASE}/api/v1/orders?${query}`, {
      headers: { cookie },
    });
    if (!response.ok) throw new Error(`list failed: ${response.status}`);
    const payload = await response.json();
    rows.push(...payload.data);
    total = payload.pagination.total;
    if (page * PAGE_SIZE >= total) break;
    page += 1;
  }
  return { rows, total };
}

async function exportOrders(cookie, params = {}) {
  const query = new URLSearchParams(params).toString();
  const response = await request(`${BASE}/api/v1/exports/orders${query ? `?${query}` : ''}`, {
    headers: { cookie },
  });
  const buffer = Buffer.from(await response.arrayBuffer());
  return { response, buffer };
}

async function readSheet(buffer) {
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(buffer);
  const sheet = workbook.getWorksheet('订单列表');
  if (!sheet) throw new Error('missing worksheet 订单列表');
  return sheet;
}

function dataRows(sheet) {
  return sheet.getRows(2, Math.max(0, sheet.rowCount - 1)) ?? [];
}

const admin = await login('admin@factory.local');
const logistics = await login('logistics@factory.local');

const all = await listAll(admin);
const expectedAmount = all.rows.reduce((sum, order) => sum + order.totalAmountCents, 0);

const exported = await exportOrders(admin);
const contentType = exported.response.headers.get('content-type') ?? '';
const disposition = exported.response.headers.get('content-disposition') ?? '';
check('exportIsXlsx', contentType.includes('spreadsheetml.sheet') && exported.buffer.length > 1000);
check('contentDisposition', /^attachment; filename="orders-\d{8}-\d{6}\.xlsx"$/.test(disposition), disposition);
check('noStore', (exported.response.headers.get('cache-control') ?? '').includes('no-store'));

const sheet = await readSheet(exported.buffer);
const headers = (sheet.getRow(1).values ?? []).slice(1);
check(
  'headersExact',
  JSON.stringify(headers) ===
    JSON.stringify([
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
    ]),
);

const rows = dataRows(sheet);
check('rowCountMatchesList', rows.length === all.total, { exported: rows.length, list: all.total });
const exportedAmount = rows.reduce((sum, row) => sum + Math.round(Number(row.getCell(11).value) * 100), 0);
check('amountsMatchList', exportedAmount === expectedAmount, {
  exportedAmountCents: exportedAmount,
  listAmountCents: expectedAmount,
});
check(
  'allOrderNumbersMatch',
  rows.length === all.rows.length &&
    rows.every((row, index) => {
      // Export and list both sort createdAt desc; compare as sets to avoid tie edge cases.
      return all.rows.some(
        (order) =>
          order.orderNo === row.getCell(1).value && order.totalAmountCents === Math.round(Number(row.getCell(11).value) * 100),
      );
    }),
);

const statuses = [
  ['COMPLETED', '已完成'],
  ['PENDING_PURCHASE', '待采购'],
  ['PURCHASING', '采购中'],
  ['PACKING', '包装中'],
];
let filtered = null;
for (const [status, label] of statuses) {
  const list = await listAll(admin, { status });
  if (list.total === 0) continue;
  const file = await exportOrders(admin, { status });
  const filteredSheet = await readSheet(file.buffer);
  const filteredRows = dataRows(filteredSheet);
  const labels = filteredRows.map((row) => row.getCell(5).value);
  filtered = { status, label, listTotal: list.total, rows: filteredRows.length, labels };
  check(
    `statusFilterMatches:${status}`,
    filteredRows.length === list.total && labels.every((value) => value === label),
    filtered,
  );
  break;
}
check('statusFilterCovered', filtered !== null);

const empty = await exportOrders(admin, { search: '__A26_NO_SUCH_ORDER__' });
const emptySheet = await readSheet(empty.buffer);
check('emptyHasHeaderOnly', emptySheet.rowCount === 1, { rowCount: emptySheet.rowCount });
check(
  'emptyHasNoSample',
  emptySheet.rowCount === 1 &&
    dataRows(emptySheet).length === 0 &&
    emptySheet.getRow(1).getCell(1).value === '订单号',
);

const site = await request(`${BASE}/api/v1/exports/orders`, { headers: { cookie: logistics } });
check('siteRoleDenied', site.status === 403, { status: site.status });
const anonymous = await request(`${BASE}/api/v1/exports/orders`);
check('anonymousDenied', anonymous.status === 401, { status: anonymous.status });

const result = {
  startedAt: new Date().toISOString(),
  dataset: {
    orders: all.total,
    amountCents: expectedAmount,
    exportedRows: rows.length,
    statusFilter: filtered,
  },
  checks,
  details,
  status: Object.values(checks).every(Boolean) ? 'PASS' : 'FAIL',
};

await writeFile(path.join(EVIDENCE, 'A26-export.json'), `${JSON.stringify(result, null, 2)}\n`);

console.log(JSON.stringify(result, null, 2));
if (result.status !== 'PASS') process.exitCode = 1;
