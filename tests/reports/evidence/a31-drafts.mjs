import { mkdir, rm, writeFile } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';

const ROOT = path.resolve(import.meta.dirname, '..', '..', '..');
const EVIDENCE = path.join(ROOT, 'tests', 'reports', 'evidence');
const API = 'http://127.0.0.1:3000/api/v1';
const WEB = 'http://127.0.0.1:4173';
const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const TMP = path.join(ROOT, '.tmp', 'a31');

const report = {
  startedAt: new Date().toISOString(),
  api: API,
  web: WEB,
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

  await waitFor(async () => (await fetch(`http://127.0.0.1:${port}/json/version`)).ok, `Edge DevTools ${port}`);
  const pages = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
  const page = pages.find((item) => item.type === 'page');
  if (!page?.webSocketDebuggerUrl) throw new Error('no CDP page target');
  const cdp = new Cdp(page.webSocketDebuggerUrl);
  await cdp.send('Page.enable');
  await cdp.send('Runtime.enable');
  await cdp.send('Network.enable');
  return { child, cdp };
}

async function screenshot(cdp, name, beyond = false) {
  const shot = await cdp.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: beyond });
  await writeFile(path.join(EVIDENCE, name), Buffer.from(shot.data, 'base64'));
}

const setInput = (id, value) => `(() => {
  const el = document.querySelector(${JSON.stringify(`#${id}`)});
  if (!el) return false;
  const proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  const setter = Object.getOwnPropertyDescriptor(proto, 'value').set;
  setter.call(el, ${JSON.stringify(String(value))});
  el.dispatchEvent(new Event('input', { bubbles: true }));
  el.dispatchEvent(new Event('change', { bubbles: true }));
  el.dispatchEvent(new Event('blur', { bubbles: true }));
  return true;
})()`;

function clickCardButton(orderNo, label) {
  return `(() => {
    const cards = [...document.querySelectorAll('.ant-card')];
    const card = cards.find((item) => item.innerText.includes(${JSON.stringify(orderNo)}));
    if (!card) return false;
    const button = [...card.querySelectorAll('button')].find(
      (item) => item.innerText.replace(/\\s/g, '') === ${JSON.stringify(label)},
    );
    if (!button) return false;
    button.click();
    return true;
  })()`;
}

function clickText(label) {
  return `(() => {
    const nodes = [...document.querySelectorAll('button')];
    const button = nodes.find((item) => item.innerText.replace(/\\s/g, '') === ${JSON.stringify(label)});
    if (!button) return false;
    button.click();
    return true;
  })()`;
}

function draftFor(prefix, orderId) {
  return `(() => {
    const raw = sessionStorage.getItem(${JSON.stringify(`factory:${prefix}:${orderId}`)});
    if (!raw) return null;
    try { return JSON.parse(raw); } catch { return { malformed: raw }; }
  })()`;
}

function factoryDraftKeys() {
  return `Object.keys(sessionStorage).filter((key) => key.startsWith('factory:'))`;
}

async function goOffline(cdp) {
  await cdp.send('Network.emulateNetworkConditions', {
    offline: true,
    latency: 0,
    downloadThroughput: 0,
    uploadThroughput: 0,
  });
}

async function goOnline(cdp) {
  await cdp.send('Network.emulateNetworkConditions', {
    offline: false,
    latency: 0,
    downloadThroughput: -1,
    uploadThroughput: -1,
  });
}

async function openCard(cdp, orderNo, label) {
  await waitFor(() => cdp.evaluate(clickCardButton(orderNo, label)), `open ${label} ${orderNo}`);
  await waitFor(() => cdp.evaluate("Boolean(document.querySelector('.ant-modal'))"), 'modal');
  await sleep(400);
}

async function logout(cdp) {
  await waitFor(() => cdp.evaluate(clickText('退出')), 'logout click');
  await waitFor(() => cdp.evaluate("document.body.innerText.includes('演示账号')"), 'login page');
  await sleep(400);
}

async function loginDemo(cdp, email) {
  await waitFor(
    () => cdp.evaluate(`(() => {
      const buttons = [...document.querySelectorAll('.demo-account')];
      const target = buttons.find((item) => item.innerText.includes(${JSON.stringify(email)}));
      if (!target) return false;
      target.click();
      return true;
    })()`),
    `demo account ${email}`,
  );
  await sleep(200);
  await waitFor(() => cdp.evaluate(clickText('登录')), 'login click');
  await waitFor(() => cdp.evaluate("location.pathname.startsWith('/tablet/')"), 'tablet home');
  await sleep(500);
}

await mkdir(TMP, { recursive: true });
await mkdir(EVIDENCE, { recursive: true });

const admin = await login('admin@factory.local');
const logistics = await login('logistics@factory.local');
const production = await login('pro-a@factory.local');
const qc = await login('qc@factory.local');
const packing = await login('pack@factory.local');

const stamp = Date.now();
const suffix = String(stamp).slice(-6);
const customer = (await request('/customers', {
  method: 'POST',
  cookie: admin.cookie,
  body: { code: `A31-CUS-${stamp}`, name: `A31 草稿客户 ${suffix}`, contactName: 'A31', phone: '13800003131' },
})).body.data;
const supplier = (await request('/suppliers', {
  method: 'POST',
  cookie: admin.cookie,
  body: { code: `A31-SUP-${stamp}`, name: `A31 草稿供应商 ${suffix}`, contactName: 'A31', phone: '13900003131' },
})).body.data;
const part = (await request('/parts', {
  method: 'POST',
  cookie: admin.cookie,
  body: { code: `A31-PART-${stamp}`, name: `A31 草稿成品 ${suffix}`, spec: 'A31-SPEC', unit: '件' },
})).body.data;
const departments = (await request('/departments?search=PROD-A', { cookie: admin.cookie })).body.data;
const departmentId = departments[0]?.id;
if (!departmentId) throw new Error('PROD-A missing');

const order = (await request('/orders', {
  method: 'POST',
  cookie: admin.cookie,
  body: {
    customerId: customer.id,
    dueDate: '2026-12-31',
    remark: 'A31 草稿/换人验收',
    items: [{ partId: part.id, quantity: 100, unitPriceCents: 1250 }],
  },
})).body.data;
const orderItemId = order.items[0].id;
const purchase = (await request(`/orders/${order.id}/purchase-orders`, {
  method: 'POST',
  cookie: admin.cookie,
  body: { supplierId: supplier.id, items: [{ orderItemId, partId: part.id, quantity: 100, unitPriceCents: 210 }] },
})).body.data;
await request(`/purchase-items/${purchase.items[0].id}/arrivals`, {
  method: 'POST',
  cookie: logistics.cookie,
  headers: { 'idempotency-key': `a31-arrival-${stamp}` },
  body: { quantity: 100 },
});
const task = (await request(`/orders/${order.id}/production-orders`, {
  method: 'POST',
  cookie: admin.cookie,
  body: { orderItemId, departmentId, processName: 'A31 车削', quantity: 100, processUnitPriceCents: 120, unitPriceVisible: true },
})).body.data;
await request(`/production-orders/${task.id}/feedbacks`, {
  method: 'POST',
  cookie: production.cookie,
  headers: { 'idempotency-key': `a31-feedback-${stamp}` },
  body: { quantity: 100 },
});
const inspection = (await request(`/orders/${order.id}/inspections`, {
  method: 'POST',
  cookie: admin.cookie,
  body: { productionOrderId: task.id, quantity: 100 },
})).body.data;
await request(`/inspections/${inspection.id}/results`, {
  method: 'POST',
  cookie: qc.cookie,
  body: { inspectedQuantity: 100, qualifiedQuantity: 100, unqualifiedQuantity: 0 },
});
await request(`/inspections/${inspection.id}/decision`, {
  method: 'POST',
  cookie: admin.cookie,
  body: { decision: 'PASS' },
});
await request(`/orders/${order.id}/dispatch-packing`, { method: 'POST', cookie: admin.cookie });

report.order = { id: order.id, orderNo: order.orderNo };
check('orderReadyForPacking', order.orderNo, report.order);

const profile = path.join(TMP, `profile-${stamp}`);
const browser = await startBrowser(9247, profile);
const { cdp } = browser;

await cdp.send('Network.setCookie', {
  name: packing.name,
  value: packing.value,
  url: WEB,
  path: '/',
  httpOnly: true,
  sameSite: 'Lax',
});

await cdp.send('Page.navigate', { url: `${WEB}/tablet/packing` });
await waitFor(() => cdp.evaluate(`document.body.innerText.includes(${JSON.stringify(order.orderNo)})`), 'packing card');
await openCard(cdp, order.orderNo, '包装');
check('packingModalOpen', await cdp.evaluate("document.body.innerText.includes('本次包装数量')"));

await cdp.evaluate(setInput('packingQuantity', 50));
await cdp.evaluate(setInput('packingRemark', 'A31 包装草稿：等待供应商确认标签'));
await goOffline(cdp);
await waitFor(() => cdp.evaluate(clickText('确认包装')), 'packing submit');
await waitFor(() => cdp.evaluate("document.body.innerText.includes('结果未知')"), 'packing unknown');
await goOnline(cdp);

const packingDraft = await cdp.evaluate(draftFor('packing-attempt', order.id));
check(
  'packingDraftPersisted',
  packingDraft?.quantity === 50 && packingDraft?.remark?.includes('A31 包装草稿') && Boolean(packingDraft?.key),
  packingDraft,
);
await screenshot(cdp, 'A31-packing-draft.png');

await cdp.send('Page.reload', { ignoreCache: true });
await waitFor(() => cdp.evaluate(`document.body.innerText.includes(${JSON.stringify(order.orderNo)})`), 'packing reload');
await openCard(cdp, order.orderNo, '包装');
const restoredPackingQuantity = await cdp.evaluate("document.querySelector('#packingQuantity')?.value");
const restoredPackingRemark = await cdp.evaluate("document.querySelector('#packingRemark')?.value");
check(
  'packingDraftRestoredAfterReload',
  restoredPackingQuantity === '50' && restoredPackingRemark?.includes('A31 包装草稿'),
  { quantity: restoredPackingQuantity, remark: restoredPackingRemark },
);
await screenshot(cdp, 'A31-packing-restored.png');

await logout(cdp);
const keysAfterLogout = await cdp.evaluate(factoryDraftKeys());
check('logoutClearsDrafts', Array.isArray(keysAfterLogout) && keysAfterLogout.length === 0, keysAfterLogout);

await loginDemo(cdp, 'logistics@factory.local');
const keysAfterSwitch = await cdp.evaluate(factoryDraftKeys());
check('switchedUserHasNoDrafts', Array.isArray(keysAfterSwitch) && keysAfterSwitch.length === 0, keysAfterSwitch);

const packingFresh = await login('pack@factory.local');
await request(`/orders/${order.id}/packing-records`, {
  method: 'POST',
  cookie: packingFresh.cookie,
  headers: { 'idempotency-key': `a31-pack-final-${stamp}` },
  body: { quantity: 100, remark: 'A31 草稿演示完成后正式包装' },
});
await request(`/orders/${order.id}/trigger-shipment`, { method: 'POST', cookie: admin.cookie });

await cdp.send('Page.navigate', { url: `${WEB}/tablet/logistics/shipping` });
await waitFor(() => cdp.evaluate(`document.body.innerText.includes(${JSON.stringify(order.orderNo)})`), 'shipping card');
await openCard(cdp, order.orderNo, '发货');
check('shippingModalOpen', await cdp.evaluate("document.body.innerText.includes('本次发货数量')"));

await cdp.evaluate(setInput('shipmentQuantity', 40));
await cdp.evaluate(setInput('shipmentRemark', 'A31 发货草稿：分批发运'));
await goOffline(cdp);
await waitFor(() => cdp.evaluate(clickText('确认发货')), 'shipping submit');
await waitFor(() => cdp.evaluate("document.body.innerText.includes('结果未知')"), 'shipping unknown');
await goOnline(cdp);

const shippingDraft = await cdp.evaluate(draftFor('shipment-attempt', order.id));
check(
  'shippingDraftPersisted',
  shippingDraft?.quantity === 40 && shippingDraft?.remark?.includes('A31 发货草稿') && Boolean(shippingDraft?.key),
  shippingDraft,
);
await screenshot(cdp, 'A31-shipping-draft.png');

await cdp.send('Page.reload', { ignoreCache: true });
await waitFor(() => cdp.evaluate(`document.body.innerText.includes(${JSON.stringify(order.orderNo)})`), 'shipping reload');
await openCard(cdp, order.orderNo, '发货');
const restoredShippingQuantity = await cdp.evaluate("document.querySelector('#shipmentQuantity')?.value");
const restoredShippingRemark = await cdp.evaluate("document.querySelector('#shipmentRemark')?.value");
check(
  'shippingDraftRestoredAfterReload',
  restoredShippingQuantity === '40' && restoredShippingRemark?.includes('A31 发货草稿'),
  { quantity: restoredShippingQuantity, remark: restoredShippingRemark },
);
await screenshot(cdp, 'A31-shipping-restored.png');

await logout(cdp);
const keysAfterShippingLogout = await cdp.evaluate(factoryDraftKeys());
check('logoutClearsShippingDrafts', Array.isArray(keysAfterShippingLogout) && keysAfterShippingLogout.length === 0, keysAfterShippingLogout);

cdp.close();
browser.child.kill();
await sleep(400);
await rm(profile, { recursive: true, force: true }).catch(() => undefined);

report.finishedAt = new Date().toISOString();
report.status = Object.values(report.checks).every(Boolean) ? 'PASS' : 'FAIL';
await writeFile(path.join(EVIDENCE, 'A31-drafts.json'), JSON.stringify(report, null, 2));
console.log(JSON.stringify(report, null, 2));
if (report.status !== 'PASS') process.exit(1);
