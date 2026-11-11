import { spawn } from 'node:child_process';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';

const ROOT = path.resolve(import.meta.dirname, '..', '..', '..');
const EVIDENCE = path.join(ROOT, 'tests', 'reports', 'evidence');
const TMP = path.join(ROOT, '.tmp', 'a27');
const API = 'http://127.0.0.1:3000/api/v1';
const WEB = 'http://127.0.0.1:4173';
const PORT = 9242;
const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';

const ids = {
  customer: '0eede45a-e369-47e2-b3e0-fa758ed57951',
  product: '50e37262-6490-4715-9409-d384064ab6a9',
  raw: '58be32c3-ffc0-4e4a-b921-d56a11ff7d8c',
  supplier: 'f94ad785-10e2-42b4-a3f6-67657e7da7db',
  department: 'd49d20f6-95aa-4b32-bf02-e57fcb682559',
};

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
}

async function withRetry(fn, label) {
  let last;
  for (let i = 0; i < 20; i += 1) {
    try {
      return await fn();
    } catch (error) {
      last = error;
      await sleep(500);
    }
  }
  throw new Error(`${label} failed after retries: ${last?.message ?? last}`);
}

async function api(pathname, { method = 'GET', body, cookie, headers = {} } = {}) {
  const response = await withRetry(
    () =>
      fetch(`${API}${pathname}`, {
        method,
        headers: {
          ...(cookie ? { cookie } : {}),
          ...(body ? { 'content-type': 'application/json' } : {}),
          ...headers,
        },
        ...(body ? { body: JSON.stringify(body) } : {}),
      }),
    `${method} ${pathname}`,
  );
  const text = await response.text();
  return { status: response.status, body: text ? JSON.parse(text) : null };
}

async function login(email) {
  const response = await withRetry(
    () =>
      fetch(`${API}/auth/login`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email, password: 'Factory123!' }),
      }),
    `login ${email}`,
  );
  if (!response.ok) throw new Error(`login ${email} -> ${response.status}`);
  return (response.headers.get('set-cookie') ?? '').split(';')[0];
}

async function waitFor(cdp, expression, label, timeout = 20000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    if (await cdp.evaluate(expression)) return;
    await sleep(250);
  }
  throw new Error(`timeout waiting for ${label}`);
}

async function screenshot(cdp, name) {
  const shot = await cdp.send('Page.captureScreenshot', {
    format: 'png',
    captureBeyondViewport: true,
  });
  await writeFile(path.join(EVIDENCE, name), Buffer.from(shot.data, 'base64'));
}

await mkdir(TMP, { recursive: true });
const admin = await login('admin@factory.local');
const logistics = await login('logistics@factory.local');
const production = await login('pro-a@factory.local');
const qc = await login('qc@factory.local');
const packing = await login('pack@factory.local');
const stamp = Date.now();

const orderResponse = await api('/orders', {
  method: 'POST',
  cookie: admin,
  body: {
    customerId: ids.customer,
    dueDate: '2026-12-31',
    remark: 'A27 通知与未读状态演示',
    items: [{ partId: ids.product, quantity: 100, unitPriceCents: 1_250 }],
  },
});
if (orderResponse.status !== 201) throw new Error(`create order ${orderResponse.status}`);
const order = orderResponse.body.data;
const orderItemId = order.items[0].id;

const purchaseResponse = await api(`/orders/${order.id}/purchase-orders`, {
  method: 'POST',
  cookie: admin,
  body: {
    supplierId: ids.supplier,
    items: [{ orderItemId, partId: ids.raw, quantity: 100, unitPriceCents: 252 }],
  },
});
if (purchaseResponse.status !== 201) throw new Error(`create purchase ${purchaseResponse.status}`);
const purchase = purchaseResponse.body.data;

const arrivalKey = `a27-arrival-${stamp}`;
const arrival = await api(`/purchase-items/${purchase.items[0].id}/arrivals`, {
  method: 'POST',
  cookie: logistics,
  headers: { 'idempotency-key': arrivalKey },
  body: { quantity: 100 },
});
if (arrival.status !== 201) throw new Error(`arrival ${arrival.status}`);

const taskResponse = await api(`/orders/${order.id}/production-orders`, {
  method: 'POST',
  cookie: admin,
  body: {
    orderItemId,
    departmentId: ids.department,
    processName: 'A27 工序',
    quantity: 100,
    processUnitPriceCents: 120,
    unitPriceVisible: true,
  },
});
if (taskResponse.status !== 201) throw new Error(`dispatch production ${taskResponse.status}`);
const task = taskResponse.body.data;

const feedback = await api(`/production-orders/${task.id}/feedbacks`, {
  method: 'POST',
  cookie: production,
  headers: { 'idempotency-key': `a27-feedback-${stamp}` },
  body: { quantity: 100 },
});
if (feedback.status !== 201) throw new Error(`feedback ${feedback.status}`);

const inspectionResponse = await api(`/orders/${order.id}/inspections`, {
  method: 'POST',
  cookie: admin,
  body: { productionOrderId: task.id, quantity: 100 },
});
if (inspectionResponse.status !== 201) throw new Error(`dispatch qc ${inspectionResponse.status}`);
const inspection = inspectionResponse.body.data;

const result = await api(`/inspections/${inspection.id}/results`, {
  method: 'POST',
  cookie: qc,
  body: { inspectedQuantity: 100, qualifiedQuantity: 100, unqualifiedQuantity: 0 },
});
if (result.status !== 201) throw new Error(`qc result ${result.status}`);

const pass = await api(`/inspections/${inspection.id}/decision`, {
  method: 'POST',
  cookie: admin,
  body: { decision: 'PASS' },
});
if (pass.status !== 200) throw new Error(`qc pass ${pass.status}`);

const dispatchPacking = await api(`/orders/${order.id}/dispatch-packing`, {
  method: 'POST',
  cookie: admin,
});
if (dispatchPacking.status !== 200) throw new Error(`dispatch packing ${dispatchPacking.status}`);

const packed = await api(`/orders/${order.id}/packing-records`, {
  method: 'POST',
  cookie: packing,
  headers: { 'idempotency-key': `a27-pack-${stamp}` },
  body: { quantity: 100 },
});
if (packed.status !== 201) throw new Error(`packing ${packed.status}`);

const trigger = await api(`/orders/${order.id}/trigger-shipment`, {
  method: 'POST',
  cookie: admin,
});
if (trigger.status !== 200) throw new Error(`trigger shipment ${trigger.status}`);

const shipped = await api(`/orders/${order.id}/shipments`, {
  method: 'POST',
  cookie: logistics,
  headers: { 'idempotency-key': `a27-ship-${stamp}` },
  body: { quantity: 100 },
});
if (shipped.status !== 201) throw new Error(`shipment ${shipped.status}`);

const before = await api(`/notifications?page=1&pageSize=100`, { cookie: admin });
if (before.status !== 200) throw new Error(`notification list ${before.status}`);
const notifications = before.body.data.filter((item) => item.orderId === order.id);
const arrivalNotification = notifications.find((item) => item.type === 'ARRIVAL_RECORDED');
if (!arrivalNotification) throw new Error('arrival notification not found');

const replay = await api(`/purchase-items/${purchase.items[0].id}/arrivals`, {
  method: 'POST',
  cookie: logistics,
  headers: { 'idempotency-key': arrivalKey },
  body: { quantity: 100 },
});
const afterReplay = await api(`/notifications?page=1&pageSize=100`, { cookie: admin });
const replayNotifications = afterReplay.body.data.filter((item) => item.orderId === order.id);

const checks = {
  thirteenNotifications: notifications.length === 13,
  arrivalNotificationPresent: Boolean(arrivalNotification),
  replayNoDuplicate: replayNotifications.length === notifications.length && [200, 201].includes(replay.status),
  unreadMatchesList: before.body.meta.unreadCount === notifications.length,
};

const userDataDir = path.join(TMP, `.edge-profile-${Date.now()}`);
await rm(userDataDir, { recursive: true, force: true }).catch(() => undefined);
const edge = spawn(
  EDGE,
  [
    '--headless=new',
    '--no-sandbox',
    '--disable-gpu',
    '--disable-features=NetworkServiceSandbox',
    `--remote-debugging-port=${PORT}`,
    `--user-data-dir=${userDataDir}`,
    '--window-size=1440,1200',
    'about:blank',
  ],
  { stdio: 'ignore', detached: false },
);

let cdp;
try {
  let version;
  for (let i = 0; i < 60; i += 1) {
    try {
      version = await (await fetch(`http://127.0.0.1:${PORT}/json/version`)).json();
      break;
    } catch {
      await sleep(250);
    }
  }
  if (!version) throw new Error('Edge CDP did not start');
  const target = await (
    await fetch(`http://127.0.0.1:${PORT}/json/new?${encodeURIComponent('about:blank')}`, { method: 'PUT' })
  ).json();
  cdp = new Cdp(target.webSocketDebuggerUrl);
  await cdp.send('Page.enable');
  await cdp.send('Runtime.enable');
  await cdp.send('Network.enable');
  await cdp.send('Network.setCookie', {
    name: 'factory_session',
    value: admin.split('=')[1],
    domain: '127.0.0.1',
    path: '/',
    httpOnly: true,
  });
  await cdp.send('Page.navigate', { url: `${WEB}/admin/notifications` });
  await waitFor(cdp, "Boolean(document.querySelector('[data-testid=notifications-page]'))", 'notifications page');
  await waitFor(
    cdp,
    `document.querySelectorAll('[data-testid^=notification-row-]').length >= ${notifications.length}`,
    'notification rows',
  );

  const ui = await cdp.evaluate(`(() => {
    const rows = [...document.querySelectorAll('[data-testid^=notification-row-]')];
    const arrival = rows.find((row) => row.innerText.includes('采购到货已登记'));
    return {
      rows: rows.length,
      unreadText: document.querySelector('[data-testid=notification-unread-count]')?.innerText ?? '',
      arrivalVisible: Boolean(arrival),
      orderVisible: rows.some((row) => row.innerText.includes(${JSON.stringify(order.orderNo)})),
      arrivalRead: arrival?.innerText.includes('已读') ?? false,
    };
  })()`);

  checks.uiAllRows = ui.rows >= 13;
  checks.uiArrivalVisible = ui.arrivalVisible;
  checks.uiOrderLink = ui.orderVisible;
  checks.uiUnreadBefore = ui.unreadText.includes(String(notifications.length));
  await screenshot(cdp, 'T29-notifications-before.png');

  const clicked = await cdp.evaluate(`(() => {
    const rows = [...document.querySelectorAll('[data-testid^=notification-row-]')];
    const arrival = rows.find((row) => row.innerText.includes('采购到货已登记'));
    const button = arrival?.querySelector('button');
    if (!button) return false;
    button.click();
    return true;
  })()`);
  if (!clicked) throw new Error('arrival mark-read button not found');
  await waitFor(
    cdp,
    `document.querySelector('[data-testid=notification-unread-count]')?.innerText.includes(${JSON.stringify(`未读 ${notifications.length - 1} 条`)})`,
    'unread count after mark read',
  );
  const afterUi = await cdp.evaluate(`(() => {
    const rows = [...document.querySelectorAll('[data-testid^=notification-row-]')];
    const arrival = rows.find((row) => row.innerText.includes('采购到货已登记'));
    return {
      unreadText: document.querySelector('[data-testid=notification-unread-count]')?.innerText ?? '',
      arrivalRead: arrival?.innerText.includes('已读') ?? false,
    };
  })()`);
  checks.uiUnreadAfter = afterUi.unreadText.includes(String(notifications.length - 1));
  checks.uiMarkedRead = afterUi.arrivalRead;
  await screenshot(cdp, 'T29-notifications-after.png');

  const unreadAfter = await api(`/notifications/unread-count`, { cookie: admin });
  checks.apiUnreadAfter = unreadAfter.body.data.unreadCount === notifications.length - 1;
  const unreadList = await api(`/notifications?unreadOnly=true&pageSize=100`, { cookie: admin });
  checks.apiUnreadListMatches = unreadList.body.meta.total === notifications.length - 1;

  const siteDenied = await api(`/notifications`, { cookie: logistics });
  checks.siteRoleDenied = siteDenied.status === 403;

  const final = { orderId: order.id, orderNo: order.orderNo, checks };
  await writeFile(path.join(EVIDENCE, 'A27-notifications.json'), JSON.stringify(final, null, 2));
  console.log(JSON.stringify({ ...final, status: Object.values(checks).every(Boolean) ? 'PASS' : 'FAIL' }, null, 2));
  if (!Object.values(checks).every(Boolean)) process.exitCode = 1;
} finally {
  cdp?.ws.close();
  edge.kill();
}
