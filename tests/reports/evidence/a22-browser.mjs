import { spawn } from 'node:child_process';
import { rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';

const ROOT = path.resolve(import.meta.dirname, '..', '..', '..');
const EVIDENCE = path.join(ROOT, 'tests', 'reports', 'evidence');
const API = 'http://127.0.0.1:3000/api/v1';
const WEB = 'http://127.0.0.1:4173';
const PORT = 9240;
const ORDER_ID = 'b1710bde-e4eb-44bb-a294-7f3259b3853f';
const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';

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
    const result = await this.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description ?? 'evaluate failed');
    return result.result.value;
  }
}

async function apiFetch(url, options = {}) {
  let lastError;
  for (let attempt = 0; attempt < 20; attempt += 1) {
    try {
      return await fetch(url, options);
    } catch (error) {
      lastError = error;
      await sleep(500);
    }
  }
  throw lastError;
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
  const shot = await cdp.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true });
  await writeFile(path.join(EVIDENCE, name), Buffer.from(shot.data, 'base64'));
}

const login = await apiFetch(`${API}/auth/login`, {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ email: 'admin@factory.local', password: 'Factory123!' }),
});
if (!login.ok) throw new Error(`login ${login.status}`);
const token = (login.headers.get('set-cookie') ?? '').split(';')[0].split('=')[1];

const apiProfit = await (
  await apiFetch(`${API}/orders/${ORDER_ID}/profit`, { headers: { cookie: `factory_session=${token}` } })
).json();

const userDataDir = path.join(EVIDENCE, `.a22-edge-profile-${Date.now()}`);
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
const checks = {
  apiGrossProfit: apiProfit.data.grossProfitCents === 87_800,
  apiMargin: apiProfit.data.grossMarginPercent === 70.24,
};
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
    value: token,
    domain: '127.0.0.1',
    path: '/',
    httpOnly: true,
  });
  await cdp.send('Page.navigate', { url: `${WEB}/admin/orders/${ORDER_ID}` });
  try {
    await waitFor(cdp, "Boolean(document.querySelector('[data-testid=\"order-profit\"]'))", 'profit section');
  } catch (error) {
    console.error(await cdp.evaluate('document.body.innerText.slice(0, 2000)'));
    await screenshot(cdp, 'T26-order-profit-debug.png');
    throw error;
  }

  const values = await cdp.evaluate(`(() => {
    const text = (id) => document.querySelector('[data-testid="' + id + '"]')?.textContent?.trim() ?? '';
    return {
      sales: text('profit-sales'),
      purchase: text('profit-purchase'),
      production: text('profit-production'),
      gross: text('profit-gross'),
      margin: text('profit-margin'),
      disclaimer: document.querySelector('[data-testid="order-profit"]')?.textContent ?? '',
    };
  })()`);

  checks.profitSectionVisible = true;
  checks.sales = values.sales === '¥1,250.00';
  checks.purchase = values.purchase === '¥252.00';
  checks.production = values.production === '¥120.00';
  checks.gross = values.gross === '¥878.00';
  checks.margin = values.margin === '70.24%';
  checks.disclaimer = values.disclaimer.includes('不等同于最终财务利润');
  await screenshot(cdp, 'T26-order-profit.png');
  await writeFile(path.join(EVIDENCE, 'A22-browser.json'), JSON.stringify({ checks, values, status: Object.values(checks).every(Boolean) ? 'PASS' : 'FAIL' }, null, 2));
} finally {
  if (cdp) cdp.ws.close();
  edge.kill();
  await sleep(1500);
  for (let attempt = 0; attempt < 5; attempt += 1) {
    try {
      await rm(userDataDir, { recursive: true, force: true });
      break;
    } catch {
      await sleep(500);
    }
  }
}

if (!Object.values(checks).every(Boolean)) {
  console.error(JSON.stringify(checks, null, 2));
  process.exitCode = 1;
} else {
  console.log(JSON.stringify(checks, null, 2));
}
