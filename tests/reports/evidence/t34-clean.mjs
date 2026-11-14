import { execFileSync, spawn } from 'node:child_process';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';

const ROOT = path.resolve(import.meta.dirname, '..', '..', '..');
const EVIDENCE = path.join(ROOT, 'tests', 'reports', 'evidence');
const CLEAN_ROOT = process.env.T34_CLEAN_ROOT ?? 'D:\\data\\factory-t34-clean';
const API = 'http://127.0.0.1:3103/api/v1';
const WEB = 'http://127.0.0.1:4175';
const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const PSQL = 'D:\\tools\\pgsql\\bin\\psql.exe';
const TMP = path.join(ROOT, '.tmp', 't34');

function envFromFile(text) {
  const values = {};
  for (const line of text.split(/\r?\n/)) {
    const match = line.match(/^([A-Z0-9_]+)="?([^"]*)"?$/);
    if (match) values[match[1]] = match[2];
  }
  return values;
}

const cleanEnv = envFromFile(await readFile(path.join(CLEAN_ROOT, '.env'), 'utf8'));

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

function startApi() {
  const child = spawn(process.execPath, ['--import', 'tsx', 'src/server.ts'], {
    cwd: path.join(CLEAN_ROOT, 'backend'),
    env: {
      ...process.env,
      ...cleanEnv,
      DATABASE_URL: cleanEnv.DATABASE_URL,
      PORT: '3103',
      UPLOAD_DIR: './.tmp/t34-uploads',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  });
  child.stdout.on('data', (chunk) => process.stdout.write(`[api] ${chunk}`));
  child.stderr.on('data', (chunk) => process.stderr.write(`[api] ${chunk}`));
  return child;
}

async function stopApi(child) {
  if (!child || child.exitCode !== null) return;
  child.kill('SIGTERM');
  await Promise.race([
    new Promise((resolve) => child.once('exit', resolve)),
    sleep(8000),
  ]);
  if (child.exitCode === null) child.kill('SIGKILL');
  await waitFor(async () => {
    try {
      await fetch('http://127.0.0.1:3103/api/v1/health');
      return false;
    } catch {
      return true;
    }
  }, 'API shutdown');
}

async function apiCall(pathname, { method = 'GET', body, cookie, headers = {} } = {}) {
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
  if (!response.ok) {
    throw new Error(`${method} ${pathname} -> ${response.status} ${text}`);
  }
  return { status: response.status, body: parsed };
}

async function login(email) {
  const response = await fetch(`${API}/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email, password: 'Factory123!' }),
  });
  if (!response.ok) throw new Error(`login ${email} -> ${response.status}`);
  const cookie = (response.headers.get('set-cookie') ?? '').split(';')[0];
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
  }, `Edge DevTools ${port}`, 30000);

  const pages = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
  const page = pages.find((item) => item.type === 'page');
  if (!page?.webSocketDebuggerUrl) throw new Error('no CDP page target');
  const cdp = new Cdp(page.webSocketDebuggerUrl);
  await cdp.send('Page.enable');
  await cdp.send('Runtime.enable');
  await cdp.send('Network.enable');
  return { child, cdp };
}

async function setSession(cdp, name, value) {
  await cdp.send('Network.setCookie', {
    name,
    value,
    url: WEB,
    path: '/',
    httpOnly: true,
    sameSite: 'Lax',
  });
}

async function screenshot(cdp, name, beyond = true) {
  const shot = await cdp.send('Page.captureScreenshot', {
    format: 'png',
    captureBeyondViewport: beyond,
  });
  await writeFile(path.join(EVIDENCE, name), Buffer.from(shot.data, 'base64'));
}

await mkdir(TMP, { recursive: true });
await mkdir(EVIDENCE, { recursive: true });

const report = {
  startedAt: new Date().toISOString(),
  cleanRoot: CLEAN_ROOT,
  cleanCommit: execFileSync('git', ['-C', CLEAN_ROOT, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(),
  checks: {},
  order: null,
};

const api = startApi();
await waitFor(async () => {
  try {
    const response = await fetch('http://127.0.0.1:3103/api/v1/health');
    return response.ok;
  } catch {
    return false;
  }
}, 'clean API start');

const admin = await login('admin@factory.local');
const logistics = await login('logistics@factory.local');
const production = await login('pro-a@factory.local');
const qc = await login('qc@factory.local');
const packing = await login('pack@factory.local');

const stamp = Date.now();
const suffix = String(stamp).slice(-6);
const customer = (await apiCall('/customers', {
  method: 'POST',
  cookie: admin.cookie,
  body: { code: `T34-CUS-${stamp}`, name: `T34 clean env customer ${suffix}`, contactName: 'T34 contact', phone: '13800003434' },
})).body.data;
const supplier = (await apiCall('/suppliers', {
  method: 'POST',
  cookie: admin.cookie,
  body: { code: `T34-SUP-${stamp}`, name: `T34 clean env supplier ${suffix}`, contactName: 'T34 supplier', phone: '13900003434' },
})).body.data;
const part = (await apiCall('/parts', {
  method: 'POST',
  cookie: admin.cookie,
  body: { code: `T34-PART-${stamp}`, name: `T34 clean env part ${suffix}`, spec: 'T34-SPEC', unit: 'pc' },
})).body.data;
const departments = (await apiCall('/departments?search=PROD-A', { cookie: admin.cookie })).body.data;
const departmentId = departments[0]?.id;
if (!departmentId) throw new Error('PROD-A department missing');

const order = (await apiCall('/orders', {
  method: 'POST',
  cookie: admin.cookie,
  body: {
    customerId: customer.id,
    dueDate: '2026-12-31',
    remark: 'T34 clean environment full flow',
    items: [{ partId: part.id, quantity: 100, unitPriceCents: 1250 }],
  },
})).body.data;
const orderItemId = order.items[0].id;

const purchase = (await apiCall(`/orders/${order.id}/purchase-orders`, {
  method: 'POST',
  cookie: admin.cookie,
  body: { supplierId: supplier.id, items: [{ orderItemId, partId: part.id, quantity: 100, unitPriceCents: 252 }] },
})).body.data;
await apiCall(`/purchase-items/${purchase.items[0].id}/arrivals`, {
  method: 'POST',
  cookie: logistics.cookie,
  headers: { 'idempotency-key': `t34-arrival-${stamp}` },
  body: { quantity: 100 },
});
const task = (await apiCall(`/orders/${order.id}/production-orders`, {
  method: 'POST',
  cookie: admin.cookie,
  body: {
    orderItemId,
    departmentId,
    processName: 'T34 process',
    quantity: 100,
    processUnitPriceCents: 120,
    unitPriceVisible: true,
  },
})).body.data;
await apiCall(`/production-orders/${task.id}/feedbacks`, {
  method: 'POST',
  cookie: production.cookie,
  headers: { 'idempotency-key': `t34-feedback-${stamp}` },
  body: { quantity: 100 },
});
const inspection = (await apiCall(`/orders/${order.id}/inspections`, {
  method: 'POST',
  cookie: admin.cookie,
  body: { productionOrderId: task.id, quantity: 100 },
})).body.data;
await apiCall(`/inspections/${inspection.id}/results`, {
  method: 'POST',
  cookie: qc.cookie,
  body: { inspectedQuantity: 100, qualifiedQuantity: 100, unqualifiedQuantity: 0 },
});
await apiCall(`/inspections/${inspection.id}/decision`, {
  method: 'POST',
  cookie: admin.cookie,
  body: { decision: 'PASS' },
});
await apiCall(`/orders/${order.id}/dispatch-packing`, { method: 'POST', cookie: admin.cookie });
await apiCall(`/orders/${order.id}/packing-records`, {
  method: 'POST',
  cookie: packing.cookie,
  headers: { 'idempotency-key': `t34-pack-${stamp}` },
  body: { quantity: 100 },
});
await apiCall(`/orders/${order.id}/trigger-shipment`, { method: 'POST', cookie: admin.cookie });
await apiCall(`/orders/${order.id}/shipments`, {
  method: 'POST',
  cookie: logistics.cookie,
  headers: { 'idempotency-key': `t34-ship-${stamp}` },
  body: { quantity: 100 },
});

const completed = (await apiCall(`/orders/${order.id}`, { cookie: admin.cookie })).body.data;
report.order = { id: completed.id, orderNo: completed.orderNo, status: completed.status, totalAmountCents: completed.totalAmountCents };
report.checks.fullFlow = completed.status === 'COMPLETED';
report.checks.amount = completed.totalAmountCents === 125000;

const profile1 = path.join(TMP, 'profile-1');
const browser1 = await startBrowser(9244, profile1);
await setSession(browser1.cdp, admin.name, admin.value);
await browser1.cdp.send('Page.navigate', { url: `${WEB}/admin/orders/${order.id}` });
await waitFor(
  () => browser1.cdp.evaluate(`document.body.innerText.includes(${JSON.stringify(order.orderNo)})`),
  'clean order page',
  30000,
);
await sleep(700);
report.checks.orderVisibleInBrowser = await browser1.cdp.evaluate(`document.body.innerText.includes('已完成')`);
report.checks.nineStages = (await browser1.cdp.evaluate(`document.querySelectorAll('.order-timeline-stages .ant-steps-item').length`)) === 9;
await screenshot(browser1.cdp, 'T34-clean-order.png');

await stopApi(api);
await browser1.cdp.send('Page.reload', { ignoreCache: true });
await waitFor(
  () => browser1.cdp.evaluate(`document.body.innerText.includes('无法连接服务器') || document.body.innerText.includes('无法确认登录状态')`),
  'backend-down error page',
  20000,
);
report.checks.backendDownError = await browser1.cdp.evaluate(
  `document.body.innerText.includes('无法连接服务器') || document.body.innerText.includes('无法确认登录状态')`,
);
await screenshot(browser1.cdp, 'T34-backend-down.png', false);

const api2 = startApi();
await waitFor(async () => {
  try {
    const response = await fetch('http://127.0.0.1:3103/api/v1/health');
    return response.ok;
  } catch {
    return false;
  }
}, 'clean API restart');
await browser1.cdp.send('Page.reload', { ignoreCache: true });
await waitFor(
  () => browser1.cdp.evaluate(`document.body.innerText.includes(${JSON.stringify(order.orderNo)})`),
  'order after API restart',
  30000,
);
report.checks.orderVisibleAfterRestart = await browser1.cdp.evaluate(`document.body.innerText.includes(${JSON.stringify(order.orderNo)})`);

const profile2 = path.join(TMP, 'profile-2');
const browser2 = await startBrowser(9245, profile2);
await setSession(browser2.cdp, admin.name, admin.value);
await browser2.cdp.send('Page.navigate', { url: `${WEB}/admin/orders/${order.id}` });
await waitFor(
  () => browser2.cdp.evaluate(`document.body.innerText.includes(${JSON.stringify(order.orderNo)})`),
  'second browser session',
  30000,
);
report.checks.secondBrowserSeesOrder = await browser2.cdp.evaluate(`document.body.innerText.includes('已完成')`);
await waitFor(
  () => browser2.cdp.evaluate(`document.querySelectorAll('.order-timeline-stages .ant-steps-item').length === 9`),
  'second browser timeline',
  30000,
);
await screenshot(browser2.cdp, 'T34-clean-second-browser.png');

const appliedMigrations = Number(
  execFileSync(
    PSQL,
    ['-h', '127.0.0.1', '-p', '55432', '-U', 'postgres', '-d', 'factory_clean_t34', '-tAc',
      'select count(*) from _prisma_migrations where finished_at is not null'],
    { encoding: 'utf8' },
  ).trim(),
);
report.checks.cleanMigrations = appliedMigrations === 25;
report.appliedMigrations = appliedMigrations;
report.finishedAt = new Date().toISOString();
report.status = Object.values(report.checks).every(Boolean) ? 'PASS' : 'FAIL';
await writeFile(path.join(EVIDENCE, 'T34-clean-environment.json'), JSON.stringify(report, null, 2));

await stopApi(api2);
browser1.cdp.close();
browser2.cdp.close();
browser1.child.kill();
browser2.child.kill();
await sleep(500);
await rm(profile1, { recursive: true, force: true }).catch(() => undefined);
await rm(profile2, { recursive: true, force: true }).catch(() => undefined);
console.log(JSON.stringify(report, null, 2));
if (report.status !== 'PASS') process.exit(1);
