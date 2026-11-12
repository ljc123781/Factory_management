import { spawn } from 'node:child_process';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';

const ROOT = path.resolve(import.meta.dirname, '..', '..', '..');
const EVIDENCE = path.join(ROOT, 'tests', 'reports', 'evidence');
const TMP = path.join(ROOT, '.tmp', 'a29');
const API = 'http://127.0.0.1:3000/api/v1';
const WEB = 'http://127.0.0.1:4173';
const PORT = 9243;
const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';

const ids = {
  customer: '0eede45a-e369-47e2-b3e0-fa758ed57951',
  product: '50e37262-6490-4715-9409-d384064ab6a9',
  raw: '58be32c3-ffc0-4e4a-b921-d56a11ff7d8c',
  supplier: 'f94ad785-10e2-42b4-a3f6-67657e7da7db',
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

async function setValue(cdp, selector, value) {
  await cdp.evaluate(`(() => {
    const el = document.querySelector(${JSON.stringify(selector)});
    if (!el) throw new Error('missing ${selector}');
    const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, ${JSON.stringify(value)});
    el.dispatchEvent(new Event('input', { bubbles: true }));
  })()`);
}

async function makeTask(adminCookie, logisticsCookie, departmentId, processName, remark, stamp) {
  const orderResponse = await api('/orders', {
    method: 'POST',
    cookie: adminCookie,
    body: {
      customerId: ids.customer,
      dueDate: '2026-12-31',
      remark,
      items: [{ partId: ids.product, quantity: 100, unitPriceCents: 1_250 }],
    },
  });
  if (orderResponse.status !== 201) throw new Error(`create order ${orderResponse.status}`);
  const order = orderResponse.body.data;
  const orderItemId = order.items[0].id;

  const purchaseResponse = await api(`/orders/${order.id}/purchase-orders`, {
    method: 'POST',
    cookie: adminCookie,
    body: {
      supplierId: ids.supplier,
      items: [{ orderItemId, partId: ids.raw, quantity: 100, unitPriceCents: 252 }],
    },
  });
  if (purchaseResponse.status !== 201) throw new Error(`create purchase ${purchaseResponse.status}`);
  const purchase = purchaseResponse.body.data;

  const arrival = await api(`/purchase-items/${purchase.items[0].id}/arrivals`, {
    method: 'POST',
    cookie: logisticsCookie,
    headers: { 'idempotency-key': `a29-arrival-${stamp}-${departmentId.slice(0, 8)}` },
    body: { quantity: 100 },
  });
  if (arrival.status !== 201) throw new Error(`arrival ${arrival.status}`);

  const taskResponse = await api(`/orders/${order.id}/production-orders`, {
    method: 'POST',
    cookie: adminCookie,
    body: {
      orderItemId,
      departmentId,
      processName,
      quantity: 100,
      processUnitPriceCents: 120,
      unitPriceVisible: true,
    },
  });
  if (taskResponse.status !== 201) throw new Error(`dispatch production ${taskResponse.status}`);
  return { order, task: taskResponse.body.data };
}

await mkdir(TMP, { recursive: true });
await rm(path.join(TMP, 'profile'), { recursive: true, force: true }).catch(() => {});
const profile = path.join(TMP, `profile-${Date.now()}`);

const admin = await login('admin@factory.local');
const logistics = await login('logistics@factory.local');
const proA = await login('pro-a@factory.local');
const stamp = Date.now();

const departments = await api('/departments', { cookie: admin });
if (departments.status !== 200) throw new Error(`departments ${departments.status}`);
const deptA = departments.body.data.find((row) => row.code === 'PROD-A');
const deptB = departments.body.data.find((row) => row.code === 'PROD-B');
if (!deptA || !deptB) throw new Error('missing production departments');

const taskA = await makeTask(admin, logistics, deptA.id, 'A29 车削', 'A29 异常上报演示（一）', stamp);
const taskB = await makeTask(admin, logistics, deptB.id, 'A29 铣削', 'A29 异常上报演示（二）', stamp);

const recordsBefore = await api('/tablet/exceptions', { cookie: admin });
if (recordsBefore.status !== 200) throw new Error(`list before ${recordsBefore.status}`);

const crossDepartment = await api('/tablet/exceptions', {
  method: 'POST',
  cookie: proA,
  body: {
    orderId: taskB.order.id,
    productionOrderId: taskB.task.id,
    description: '跨部门异常尝试，应被拒绝',
  },
});
const recordsAfterCross = await api('/tablet/exceptions', { cookie: admin });

const edge = spawn(
  EDGE,
  [
    '--headless=new',
    '--no-sandbox',
    '--disable-gpu',
    '--disable-features=NetworkServiceSandbox',
    `--remote-debugging-port=${PORT}`,
    `--user-data-dir=${profile}`,
    '--window-size=1440,1000',
    'about:blank',
  ],
  { stdio: 'ignore' },
);

let cdp;
try {
  let target;
  for (let i = 0; i < 60; i += 1) {
    try {
      const targets = await (await fetch(`http://127.0.0.1:${PORT}/json`)).json();
      target = targets.find((item) => item.type === 'page');
      if (target) break;
    } catch {
      // browser still starting
    }
    await sleep(500);
  }
  if (!target) throw new Error('no CDP target');

  cdp = new Cdp(target.webSocketDebuggerUrl);
  await cdp.send('Page.enable');
  await cdp.send('Runtime.enable');
  await cdp.send('Network.enable');
  await cdp.send('Network.setCookie', {
    name: 'factory_session',
    value: proA.split('=')[1],
    domain: '127.0.0.1',
    path: '/',
    httpOnly: true,
  });
  await cdp.send('Page.navigate', { url: `${WEB}/tablet/exceptions` });
  await waitFor(cdp, "Boolean(document.querySelector('[data-testid=\"exception-report-page\"]'))", 'exception page');
  await waitFor(cdp, "Boolean(document.querySelector('#exception-order'))", 'order select');

  await cdp.evaluate(
    "document.querySelector('#exception-order').closest('.ant-select').dispatchEvent(new MouseEvent('mousedown',{bubbles:true}))",
  );
  await waitFor(
    cdp,
    `[...document.querySelectorAll('.ant-select-item-option')].some((node) => node.innerText.includes(${JSON.stringify(taskA.order.orderNo)}))`,
    'order options',
  );
  await sleep(300);
  const optionClicked = await cdp.evaluate(`(() => {
    const target = [...document.querySelectorAll('.ant-select-item-option')].find((node) =>
      node.innerText.includes(${JSON.stringify(taskA.order.orderNo)}),
    );
    if (!target) return false;
    target.click();
    return true;
  })()`);
  if (!optionClicked) throw new Error('order option not clickable');
  await waitFor(cdp, "Boolean(document.querySelector('[data-testid=\"exception-task\"]'))", 'task snapshot');
  const taskSnapshotVisible = await cdp.evaluate(
    "document.querySelector('[data-testid=\"exception-task\"]').innerText.includes('A29 车削')",
  );

  await setValue(cdp, '#exception-description', 'A29 现场异常：夹具磨损导致尺寸偏差，已停机并隔离本批物料。');
  await cdp.evaluate("document.querySelector('[data-testid=\"exception-submit\"]').click()");
  await waitFor(
    cdp,
    `document.body.innerText.includes('异常已上报') && document.querySelectorAll('tbody tr').length > 0`,
    'submitted report',
    30000,
  );
  await screenshot(cdp, 'T31-exception-report.png');

  const recordsAfter = await api('/tablet/exceptions', { cookie: admin });
  const mine = await api('/tablet/exceptions', { cookie: proA });
  const created = recordsAfter.body.data.find(
    (row) => row.orderNo === taskA.order.orderNo && row.reporter.email === 'pro-a@factory.local',
  );
  if (!created) throw new Error('created report missing from admin list');

  const summary = await api(`/orders/${taskA.order.id}/operation-summary`, { cookie: admin });
  const produced = summary.body?.data?.perItem?.[0]?.produced;
  const orderStatus = summary.body?.data?.status;

  await cdp.send('Network.setCookie', {
    name: 'factory_session',
    value: admin.split('=')[1],
    domain: '127.0.0.1',
    path: '/',
    httpOnly: true,
  });
  await cdp.send('Page.navigate', { url: `${WEB}/admin/exceptions` });
  await waitFor(cdp, "Boolean(document.querySelector('[data-testid=\"exceptions-page\"]'))", 'admin exception page');
  await waitFor(
    cdp,
    `document.body.innerText.includes(${JSON.stringify(taskA.order.orderNo)}) && document.body.innerText.includes('生产一部员工')`,
    'admin list row',
  );
  await screenshot(cdp, 'T31-exception-admin.png');

  await cdp.evaluate(`(() => {
    const rows = [...document.querySelectorAll('tbody tr')];
    const row = rows.find((node) => node.innerText.includes(${JSON.stringify(taskA.order.orderNo)}));
    const button = [...row.querySelectorAll('button')].find((node) => node.innerText.includes('详情'));
    button.click();
  })()`);
  await waitFor(cdp, "document.body.innerText.includes('问题描述')", 'admin detail drawer');
  await sleep(500);
  await screenshot(cdp, 'T31-exception-admin-detail.png');

  const beforeTotal = recordsBefore.body.meta.total;
  const afterCrossTotal = recordsAfterCross.body.meta.total;
  const checks = {
    taskSnapshotVisible,
    reportCreated: Boolean(created),
    reportHasTaskSnapshot: created?.productionTask?.processName === 'A29 车削',
    reporterSnapshot: created?.reporter?.email === 'pro-a@factory.local' && created?.reporter?.role === 'PRODUCTION',
    ownListHasOne: mine.body.meta.total >= 1 && mine.body.data.some((row) => row.id === created?.id),
    crossDepartmentRejected: crossDepartment.status === 403 && crossDepartment.body?.error?.code === 'EXCEPTION_TASK_FORBIDDEN',
    crossDepartmentDidNotCreate: afterCrossTotal === beforeTotal,
    adminSeesReport: recordsAfter.body.data.some((row) => row.id === created?.id),
    completionUnchanged: produced === 0 && orderStatus === 'IN_PRODUCTION',
    reportTimePresent: Boolean(created?.createdAt),
  };

  await writeFile(
    path.join(EVIDENCE, 'A29-exceptions.json'),
    JSON.stringify(
      {
        orderNo: taskA.order.orderNo,
        reportId: created?.id,
        taskId: taskA.task.id,
        checks,
        status: Object.values(checks).every(Boolean) ? 'PASS' : 'FAIL',
      },
      null,
      2,
    ),
  );
  console.log(JSON.stringify({ orderNo: taskA.order.orderNo, checks }, null, 2));
  if (!Object.values(checks).every(Boolean)) process.exitCode = 1;
} finally {
  try {
    cdp?.ws.close();
  } catch {
    // ignore
  }
  edge.kill();
  await sleep(500);
  await rm(profile, { recursive: true, force: true }).catch(() => {});
}
