import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';

const ROOT = path.resolve(import.meta.dirname, '..', '..', '..');
const EVIDENCE = path.join(ROOT, 'tests', 'reports', 'evidence');
const API = 'http://127.0.0.1:3000/api/v1';
const WEB = 'http://127.0.0.1:4173';
const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const TMP = path.join(ROOT, '.tmp', 'responsive');

const a31 = JSON.parse(await readFile(path.join(EVIDENCE, 'A31-drafts.json'), 'utf8'));
const order = a31.order;
if (!order?.id || !order?.orderNo) throw new Error('A31 order missing');

const report = {
  startedAt: new Date().toISOString(),
  orderNo: order.orderNo,
  viewports: {},
  checks: {},
};

function check(name, ok, detail) {
  report.checks[name] = Boolean(ok);
  if (detail !== undefined) report.viewports[name] = detail;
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

async function screenshot(cdp, name) {
  const shot = await cdp.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true });
  await writeFile(path.join(EVIDENCE, name), Buffer.from(shot.data, 'base64'));
}

async function inspect(cdp, label) {
  const metrics = await cdp.evaluate(`(() => ({
    innerWidth: window.innerWidth,
    scrollWidth: document.documentElement.scrollWidth,
    bodyScrollWidth: document.body.scrollWidth,
    overflowX: getComputedStyle(document.documentElement).overflowX
  }))()`);
  const fits = metrics.scrollWidth <= metrics.innerWidth + 1;
  check(label, fits, metrics);
  return metrics;
}

await mkdir(TMP, { recursive: true });
await mkdir(EVIDENCE, { recursive: true });

const admin = await login('admin@factory.local');
const profile = path.join(TMP, `profile-${Date.now()}`);
const browser = await startBrowser(9248, profile);
const { cdp } = browser;

await cdp.send('Network.setCookie', {
  name: admin.name,
  value: admin.value,
  url: WEB,
  path: '/',
  httpOnly: true,
  sameSite: 'Lax',
});

const viewports = [
  { name: '1440', width: 1440, height: 900, mobile: false },
  { name: '1024', width: 1024, height: 768, mobile: false },
  { name: '390', width: 390, height: 844, mobile: true },
];

for (const viewport of viewports) {
  await cdp.send('Emulation.setDeviceMetricsOverride', {
    width: viewport.width,
    height: viewport.height,
    deviceScaleFactor: 1,
    mobile: viewport.mobile,
  });

  await cdp.send('Page.navigate', { url: `${WEB}/admin` });
  await waitFor(() => cdp.evaluate("document.body.innerText.includes('订单状态分布')"), `dashboard ${viewport.name}`);
  await waitFor(() => cdp.evaluate("document.body.innerText.includes('订单毛利明细')"), `dashboard table ${viewport.name}`);
  await sleep(500);
  await screenshot(cdp, `T36-responsive-dashboard-${viewport.name}.png`);
  await inspect(cdp, `dashboard_${viewport.name}`);

  await cdp.send('Page.navigate', { url: `${WEB}/admin/orders/${order.id}` });
  await waitFor(
    () => cdp.evaluate(`document.body.innerText.includes(${JSON.stringify(order.orderNo)})`),
    `order ${viewport.name}`,
  );
  await waitFor(
    () => cdp.evaluate("document.querySelectorAll('.order-timeline-stages .ant-steps-item').length === 9"),
    `order timeline ${viewport.name}`,
  );
  await sleep(500);
  await screenshot(cdp, `T36-responsive-order-${viewport.name}.png`);
  await inspect(cdp, `order_${viewport.name}`);
}

cdp.close();
browser.child.kill();
await sleep(400);
await rm(profile, { recursive: true, force: true }).catch(() => undefined);

report.finishedAt = new Date().toISOString();
report.status = Object.values(report.checks).every(Boolean) ? 'PASS' : 'FAIL';
await writeFile(path.join(EVIDENCE, 'T36-responsive.json'), JSON.stringify(report, null, 2));
console.log(JSON.stringify(report, null, 2));
if (report.status !== 'PASS') process.exit(1);
