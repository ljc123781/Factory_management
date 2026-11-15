import { createRequire } from 'node:module';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';

const requireFromBackend = createRequire(new URL('../../../backend/package.json', import.meta.url));
const ExcelJS = requireFromBackend('exceljs');

const ROOT = path.resolve(import.meta.dirname, '..', '..', '..');
const EVIDENCE = path.join(ROOT, 'tests', 'reports', 'evidence');
const API = 'http://127.0.0.1:3104/api/v1';
const WEB = 'http://127.0.0.1:4176';
const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const TMP = path.join(ROOT, '.tmp', 't36');

const report = {
  startedAt: new Date().toISOString(),
  api: API,
  web: WEB,
  version: 'T36 final rehearsal',
  checks: {},
  details: {},
};

function check(name, ok, detail) {
  report.checks[name] = Boolean(ok);
  if (detail !== undefined) report.details[name] = detail;
}

async function waitFor(fn, label, timeout = 30000) {
  const deadline = Date.now() + timeout;
  let last;
  while (Date.now() < deadline) {
    try {
      const value = await fn();
      if (value) return value;
    } catch (error) {
      last = error;
    }
    await sleep(250);
  }
  throw new Error(`${label} timed out: ${last?.message ?? 'no result'}`);
}

async function request(pathname, { method = 'GET', cookie, body, headers = {} } = {}) {
  let last;
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    try {
      const response = await fetch(`${API}${pathname}`, {
        method,
        headers: {
          ...(cookie ? { cookie } : {}),
          ...(body ? { 'content-type': 'application/json' } : {}),
          ...headers,
        },
        ...(body ? { body: JSON.stringify(body) } : {}),
      });
      const text = await response.text();
      const parsed = text ? JSON.parse(text) : null;
      if (!response.ok) throw new Error(`${method} ${pathname} -> ${response.status} ${text}`);
      return { response, body: parsed, requestId: response.headers.get('x-request-id') };
    } catch (error) {
      last = error;
      await sleep(400 * attempt);
    }
  }
  throw last;
}

async function login(email) {
  const response = await fetch(`${API}/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email, password: 'Factory123!' }),
  });
  if (!response.ok) throw new Error(`login ${email} -> ${response.status}`);
  const raw = response.headers.getSetCookie?.()[0] ?? response.headers.get('set-cookie');
  const cookie = raw.split(';')[0];
  const separator = cookie.indexOf('=');
  return { cookie, name: cookie.slice(0, separator), value: cookie.slice(separator + 1) };
}

class Cdp {
  constructor(url) {
    this.ws = new WebSocket(url);
    this.id = 0;
    this.pending = new Map();
    this.ready = new Promise((resolve, reject) => {
      this.ws.addEventListener('open', resolve, { once: true });
      this.ws.addEventListener('error', reject, { once: true });
    });
    this.ws.addEventListener('message', (event) => {
      const message = JSON.parse(event.data);
      if (message.id && this.pending.has(message.id)) {
        const { resolve, reject } = this.pending.get(message.id);
        this.pending.delete(message.id);
        if (message.error) reject(new Error(message.error.message));
        else resolve(message.result);
      }
    });
  }
  async send(method, params = {}) {
    await this.ready;
    const id = ++this.id;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }
  async evaluate(expression) {
    const result = await this.send('Runtime.evaluate', {
      expression,
      awaitPromise: true,
      returnByValue: true,
    });
    if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description ?? 'evaluate failed');
    return result.result.value;
  }
  close() {
    this.ws.close();
  }
}

async function startBrowser(port, profile) {
  await rm(profile, { recursive: true, force: true }).catch(() => undefined);
  const child = spawn(EDGE, [
    '--headless=new',
    '--no-sandbox',
    '--disable-gpu',
    '--disable-features=NetworkServiceSandbox',
    '--no-first-run',
    '--no-default-browser-check',
    `--remote-debugging-port=${port}`,
    `--user-data-dir=${profile}`,
    '--window-size=1440,1200',
    'about:blank',
  ], { stdio: 'ignore', windowsHide: true });

  await waitFor(async () => {
    const response = await fetch(`http://127.0.0.1:${port}/json/version`);
    return response.ok;
  }, `Edge DevTools ${port}`);
  const pages = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
  const page = pages.find((item) => item.type === 'page');
  if (!page?.webSocketDebuggerUrl) throw new Error('no CDP page target');
  const cdp = new Cdp(page.webSocketDebuggerUrl);
  await cdp.send('Page.enable');
  await cdp.send('Runtime.enable');
  await cdp.send('Network.enable');
  return { child, cdp };
}

async function screenshot(cdp, name) {
  const shot = await cdp.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true });
  await writeFile(path.join(EVIDENCE, name), Buffer.from(shot.data, 'base64'));
}

await mkdir(TMP, { recursive: true });
await mkdir(EVIDENCE, { recursive: true });

const admin = await login('admin@factory.local');
const logistics = await login('logistics@factory.local');
const production = await login('pro-a@factory.local');
const qc = await login('qc@factory.local');
const packing = await login('pack@factory.local');
check('fiveRolesLogin', true);

const stamp = Date.now();
const suffix = String(stamp).slice(-6);
const customer = (await request('/customers', {
  method: 'POST', cookie: admin.cookie,
  body: { code: `T36-CUS-${stamp}`, name: `T36 演示客户 ${suffix}`, contactName: '演示联系人', phone: '13800003636' },
})).body.data;
const supplier = (await request('/suppliers', {
  method: 'POST', cookie: admin.cookie,
  body: { code: `T36-SUP-${stamp}`, name: `T36 演示供应商 ${suffix}`, contactName: '供应商联系人', phone: '13900003636' },
})).body.data;
const part = (await request('/parts', {
  method: 'POST', cookie: admin.cookie,
  body: { code: `T36-PART-${stamp}`, name: `T36 演示成品 ${suffix}`, spec: 'T36-SPEC', unit: '件' },
})).body.data;
const departments = (await request('/departments?search=PROD-A', { cookie: admin.cookie })).body.data;
const departmentId = departments[0]?.id;
if (!departmentId) throw new Error('PROD-A missing');

const created = await request('/orders', {
  method: 'POST', cookie: admin.cookie,
  body: {
    customerId: customer.id,
    dueDate: '2026-12-31',
    remark: 'T36 最终彩排全流程',
    items: [{ partId: part.id, quantity: 100, unitPriceCents: 1250 }],
  },
});
const order = created.body.data;
const orderItemId = order.items[0].id;
report.order = { id: order.id, orderNo: order.orderNo, requestId: created.requestId };
check('orderCreated', order.status === 'PENDING_PURCHASE' && created.requestId, { orderNo: order.orderNo, requestId: created.requestId });

const purchase = (await request(`/orders/${order.id}/purchase-orders`, {
  method: 'POST', cookie: admin.cookie,
  body: { supplierId: supplier.id, items: [{ orderItemId, partId: part.id, quantity: 120, unitPriceCents: 210 }] },
})).body.data;
await request(`/purchase-items/${purchase.items[0].id}/arrivals`, {
  method: 'POST', cookie: logistics.cookie,
  headers: { 'idempotency-key': `t36-arrival-${stamp}` },
  body: { quantity: 120 },
});
const task = (await request(`/orders/${order.id}/production-orders`, {
  method: 'POST', cookie: admin.cookie,
  body: { orderItemId, departmentId, processName: 'T36 车削', quantity: 100, processUnitPriceCents: 120, unitPriceVisible: true },
})).body.data;
await request(`/production-orders/${task.id}/feedbacks`, {
  method: 'POST', cookie: production.cookie,
  headers: { 'idempotency-key': `t36-feedback-${stamp}` },
  body: { quantity: 100 },
});
const inspection = (await request(`/orders/${order.id}/inspections`, {
  method: 'POST', cookie: admin.cookie,
  body: { productionOrderId: task.id, quantity: 100 },
})).body.data;
await request(`/inspections/${inspection.id}/results`, {
  method: 'POST', cookie: qc.cookie,
  body: { inspectedQuantity: 100, qualifiedQuantity: 100, unqualifiedQuantity: 0 },
});
await request(`/inspections/${inspection.id}/decision`, {
  method: 'POST', cookie: admin.cookie,
  body: { decision: 'PASS' },
});
await request(`/orders/${order.id}/dispatch-packing`, { method: 'POST', cookie: admin.cookie });
await request(`/orders/${order.id}/packing-records`, {
  method: 'POST', cookie: packing.cookie,
  headers: { 'idempotency-key': `t36-pack-${stamp}` },
  body: { quantity: 100 },
});
await request(`/orders/${order.id}/trigger-shipment`, { method: 'POST', cookie: admin.cookie });
await request(`/orders/${order.id}/shipments`, {
  method: 'POST', cookie: logistics.cookie,
  headers: { 'idempotency-key': `t36-ship-${stamp}` },
  body: { quantity: 100 },
});

const completed = (await request(`/orders/${order.id}`, { cookie: admin.cookie })).body.data;
check('fullFlowCompleted', completed.status === 'COMPLETED', completed.status);
check('amountCents', completed.totalAmountCents === 125000, completed.totalAmountCents);

const timeline = (await request(`/orders/${order.id}/timeline`, { cookie: admin.cookie })).body.data;
check('thirteenEvents', timeline.events.length === 13, timeline.events.map((event) => event.type));
check('nineStages', timeline.stages.length === 9, timeline.stages.map((stage) => `${stage.key}:${stage.state}`));
check('electroplatingNotApplicable', timeline.stages.some((stage) => stage.key === 'ELECTROPLATING' && stage.state === 'NOT_APPLICABLE'));

const profit = (await request(`/orders/${order.id}/profit`, { cookie: admin.cookie })).body.data;
check('profitMatchesA22', profit.grossProfitCents === 87800 && profit.grossMarginBasisPoints === 7024, {
  salesCents: profit.salesCents,
  purchaseCents: profit.purchaseCents,
  productionCents: profit.productionCents,
  grossProfitCents: profit.grossProfitCents,
  grossMarginPercent: profit.grossMarginPercent,
});

const pdf = Buffer.from('%PDF-1.4\n% T36 demo attachment\n1 0 obj<</Type/Catalog>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n');
const form = new FormData();
form.append('file', new Blob([pdf], { type: 'application/pdf' }), 'T36-验收单.pdf');
const uploadResponse = await fetch(`${API}/orders/${order.id}/attachments`, {
  method: 'POST', headers: { cookie: admin.cookie }, body: form,
});
if (!uploadResponse.ok) throw new Error(`attachment upload -> ${uploadResponse.status} ${await uploadResponse.text()}`);
const attachment = (await uploadResponse.json()).data;
form.delete?.('file');
const download = await fetch(`${API}/orders/${order.id}/attachments/${attachment.id}/download`, { headers: { cookie: admin.cookie } });
const downloaded = Buffer.from(await download.arrayBuffer());
check('attachmentRoundTrip', download.ok && downloaded.equals(pdf), { id: attachment.id, bytes: downloaded.length });

const notifications = (await request('/notifications?pageSize=100', { cookie: admin.cookie })).body;
const orderNotifications = notifications.data.filter((item) => item.orderId === order.id);
check('notificationsForOrder', orderNotifications.length === 13, { count: orderNotifications.length, unread: notifications.meta.unreadCount });

const stats = (await request('/dashboard/order-stats', { cookie: admin.cookie })).body.data;
const completedCount = stats.byStatus?.find((item) => item.status === 'COMPLETED')?.count ?? 0;
check('dashboardCountsCompleted', stats.totalOrders >= 1 && Number(completedCount) >= 1, stats);

const exported = await fetch(`${API}/exports/orders`, { headers: { cookie: admin.cookie } });
if (!exported.ok) throw new Error(`export -> ${exported.status}`);
const workbook = new ExcelJS.Workbook();
await workbook.xlsx.load(Buffer.from(await exported.arrayBuffer()));
const sheet = workbook.getWorksheet('订单列表');
const header = sheet.getRow(1).values.slice(1);
const orderColumn = header.indexOf('订单号') + 1;
const amountColumn = header.indexOf('订单金额（元）') + 1;
let exportedRow = null;
sheet.eachRow((row, rowNumber) => {
  if (rowNumber > 1 && row.getCell(orderColumn).text === order.orderNo) {
    exportedRow = { orderNo: row.getCell(orderColumn).text, amount: row.getCell(amountColumn).value };
  }
});
check('exportContainsOrder', exportedRow?.orderNo === order.orderNo && Math.round(Number(exportedRow.amount) * 100) === 125000, exportedRow);

const profile = path.join(TMP, `profile-${stamp}`);
const browser = await startBrowser(9246, profile);
await browser.cdp.send('Network.setCookie', {
  name: admin.name, value: admin.value, url: WEB, path: '/', httpOnly: true, sameSite: 'Lax',
});

await browser.cdp.send('Page.navigate', { url: `${WEB}/admin` });
await waitFor(() => browser.cdp.evaluate("document.body.innerText.includes('订单总数')"), 'dashboard');
await sleep(600);
check('uiDashboardVisible', await browser.cdp.evaluate("document.body.innerText.includes('订单状态分布') && document.body.innerText.includes('利润汇总')"));
await screenshot(browser.cdp, 'T36-demo-dashboard.png');

await browser.cdp.send('Page.navigate', { url: `${WEB}/admin/orders/${order.id}` });
await waitFor(() => browser.cdp.evaluate(`document.body.innerText.includes(${JSON.stringify(order.orderNo)})`), 'order detail');
await waitFor(() => browser.cdp.evaluate("document.querySelectorAll('.order-timeline-stages .ant-steps-item').length === 9"), 'timeline stages');
await sleep(600);
check('uiOrderTimeline', await browser.cdp.evaluate("document.body.innerText.includes('事件记录') && document.body.innerText.includes('70.24')"));
check('uiAttachmentVisible', await browser.cdp.evaluate("document.body.innerText.includes('T36-验收单.pdf')"));
await screenshot(browser.cdp, 'T36-demo-order.png');

await browser.cdp.send('Page.navigate', { url: `${WEB}/admin/notifications` });
await waitFor(() => browser.cdp.evaluate("document.body.innerText.includes('未读')"), 'notifications');
await sleep(500);
check('uiNotificationsVisible', await browser.cdp.evaluate("document.body.innerText.includes('采购到货已登记')"));
await screenshot(browser.cdp, 'T36-demo-notifications.png');

browser.cdp.close();
browser.child.kill();
await sleep(400);
await rm(profile, { recursive: true, force: true }).catch(() => undefined);

report.finishedAt = new Date().toISOString();
report.status = Object.values(report.checks).every(Boolean) ? 'PASS' : 'FAIL';
await writeFile(path.join(EVIDENCE, 'T36-rehearsal.json'), JSON.stringify(report, null, 2));
console.log(JSON.stringify(report, null, 2));
if (report.status !== 'PASS') process.exit(1);
