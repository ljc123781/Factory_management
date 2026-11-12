import { spawn } from 'node:child_process';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';

const ROOT = path.resolve(import.meta.dirname, '..', '..', '..');
const EVIDENCE = path.join(ROOT, 'tests', 'reports', 'evidence');
const TMP = path.join(ROOT, '.tmp', 'a28');
const API = 'http://127.0.0.1:3000/api/v1';
const WEB = 'http://127.0.0.1:4173';
const PORT = 9243;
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

async function api(pathname, { cookie } = {}) {
  const response = await withRetry(
    () => fetch(`${API}${pathname}`, { headers: cookie ? { cookie } : {} }),
    `GET ${pathname}`,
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

async function screenshot(cdp, name, beyond = true) {
  const shot = await cdp.send('Page.captureScreenshot', {
    format: 'png',
    captureBeyondViewport: beyond,
  });
  await writeFile(path.join(EVIDENCE, name), Buffer.from(shot.data, 'base64'));
}

const textOf = (selector) =>
  `(document.querySelector(${JSON.stringify(selector)})?.innerText ?? '')`;
const numberIn = (text) => {
  const matches = String(text).match(/-?[\d,]+(?:\.\d+)?/g) ?? [];
  if (matches.length === 0) return null;
  return Number(matches[matches.length - 1].replaceAll(',', ''));
};

await mkdir(TMP, { recursive: true });
const admin = await login('admin@factory.local');
const logistics = await login('logistics@factory.local');

const statsResponse = await api('/dashboard/order-stats', { cookie: admin });
if (statsResponse.status !== 200) throw new Error(`order-stats ${statsResponse.status}`);
const stats = statsResponse.body.data;
const pageResponse = await api('/orders?pageSize=100', { cookie: admin });
const page = pageResponse.body;
const countsMatchList =
  page.pagination.total === stats.totalOrders &&
  stats.byStatus.reduce((total, row) => total + row.count, 0) === stats.totalOrders;
const perStatus = [];
for (const row of stats.byStatus) {
  const filtered = (await api(`/orders?status=${row.status}&pageSize=100`, { cookie: admin })).body;
  perStatus.push({ status: row.status, dashboard: row.count, list: filtered.pagination.total });
}

const profitResponse = await api('/dashboard/profit-stats', { cookie: admin });
if (profitResponse.status !== 200) throw new Error(`profit-stats ${profitResponse.status}`);
const profit = profitResponse.body.data;
const sumRows = profit.byOrder.reduce(
  (total, row) => ({
    salesCents: total.salesCents + row.salesCents,
    purchaseCents: total.purchaseCents + row.purchaseCents,
    productionCents: total.productionCents + row.productionCents,
    grossProfitCents: total.grossProfitCents + row.grossProfitCents,
  }),
  { salesCents: 0, purchaseCents: 0, productionCents: 0, grossProfitCents: 0 },
);
const profitRowsMatch =
  profit.salesCents === sumRows.salesCents &&
  profit.purchaseCents === sumRows.purchaseCents &&
  profit.productionCents === sumRows.productionCents &&
  profit.grossProfitCents === sumRows.grossProfitCents;
const detailMismatches = [];
for (const row of profit.byOrder.slice(0, 10)) {
  const detail = (await api(`/orders/${row.orderId}/profit`, { cookie: admin })).body.data;
  if (detail.salesCents !== row.salesCents || detail.grossProfitCents !== row.grossProfitCents) {
    detailMismatches.push(row.orderId);
  }
}

const progressResponse = await api('/dashboard/production-progress', { cookie: admin });
if (progressResponse.status !== 200) throw new Error(`production-progress ${progressResponse.status}`);
const progress = progressResponse.body.data;
const progressConsistent =
  progress.dispatchedQuantity === 0
    ? progress.progressBasisPoints === 0
    : progress.progressBasisPoints ===
      Math.min(10_000, Math.round((progress.reportedQuantity * 10_000) / progress.dispatchedQuantity));

const siteForbidden = await api('/dashboard/order-stats', { cookie: logistics });
const anonymous = await fetch(`${API}/dashboard/order-stats`);
const securityOk = siteForbidden.status === 403 && anonymous.status === 401;

const profile = path.join(TMP, `edge-profile-${Date.now()}`);
const edge = spawn(
  EDGE,
  [
    '--headless=new',
    '--no-sandbox',
    '--disable-gpu',
    '--disable-features=NetworkServiceSandbox',
    '--remote-debugging-port=' + PORT,
    `--user-data-dir=${profile}`,
    '--window-size=1400,1000',
    'about:blank',
  ],
  { stdio: 'ignore' },
);

try {
  let targets;
  await withRetry(async () => {
    const response = await fetch(`http://127.0.0.1:${PORT}/json/list`);
    targets = await response.json();
  }, 'edge targets');
  const target = targets.find((entry) => entry.type === 'page');
  const cdp = new Cdp(target.webSocketDebuggerUrl);
  await cdp.send('Page.enable');
  await cdp.send('Runtime.enable');
  await cdp.send('Network.enable');
  await cdp.send('Network.setCookie', {
    name: 'factory_session',
    value: admin.split('=').slice(1).join('='),
    domain: '127.0.0.1',
    path: '/',
  });

  await cdp.send('Page.navigate', { url: `${WEB}/admin` });
  await waitFor(cdp, "document.body.innerText.includes('订单状态分布')", 'dashboard render');
  await waitFor(cdp, '!document.querySelector(".ant-skeleton")', 'dashboard loaded');

  const totalText = await cdp.evaluate(textOf('[data-testid="dashboard-kpi-total"]'));
  const uiTotal = numberIn(totalText);
  const uiStatuses = [];
  for (const row of stats.byStatus) {
    const text = await cdp.evaluate(textOf(`[data-testid="dashboard-status-${row.status}"]`));
    const countText = await cdp.evaluate(
      `(document.querySelector('[data-testid="dashboard-status-${row.status}"] h4')?.innerText ?? '')`,
    );
    uiStatuses.push({ status: row.status, text, value: numberIn(countText) });
  }
  const uiCountsMatch = uiStatuses.every(
    (row) => row.value === stats.byStatus.find((item) => item.status === row.status)?.count,
  );
  const uiTotalMatch = uiTotal === stats.totalOrders;
  const productionText = await cdp.evaluate(textOf('[data-testid="dashboard-production-progress"]'));
  const noFakeEfficiency = productionText.includes('不计算每小时产能') && !productionText.includes('件/小时');
  const profitText = await cdp.evaluate(textOf('[data-testid="dashboard-profit-summary"]'));
  const profitTableRows = await cdp.evaluate(
    'document.querySelectorAll(\'[data-testid="dashboard-profit-table"] .ant-table-tbody tr.ant-table-row\').length',
  );
  const profitTableText = await cdp.evaluate(textOf('[data-testid="dashboard-profit-table"]'));
  const uiProfitMatches =
    profitText.includes((profit.grossProfitCents / 100).toLocaleString('zh-CN', { minimumFractionDigits: 2 })) ||
    profitText.includes(String(profit.grossProfitCents / 100));
  const emptyStateSource = 'backend/tests/integration/dashboard.test.ts';

  await screenshot(cdp, 'T30-dashboard.png');

  await cdp.evaluate('document.querySelector(\'[data-testid="dashboard-status-COMPLETED"]\').click()');
  await waitFor(cdp, "location.pathname === '/admin/orders' && location.search.includes('status=COMPLETED')", 'drilldown');
  await waitFor(cdp, '!document.querySelector(".ant-table-loading")', 'drilldown table');
  await sleep(500);
  const drilldownText = await cdp.evaluate('document.body.innerText');
  const drilldownTags = await cdp.evaluate(
    'Array.from(document.querySelectorAll(".ant-table-tbody .ant-tag")).map((node) => node.innerText.trim())',
  );
  const completedCount = stats.byStatus.find((row) => row.status === 'COMPLETED')?.count ?? 0;
  const drilldownMatches =
    drilldownText.includes(`共 ${completedCount} 张订单`) &&
    drilldownTags.length > 0 &&
    drilldownTags.every((tag) => tag === '已完成');
  await screenshot(cdp, 'T30-dashboard-drilldown.png');

  const checks = {
    eightStatusCards: uiStatuses.length === 8,
    countsMatchList,
    perStatusMatchesList: perStatus.every((row) => row.dashboard === row.list),
    uiCountsMatch: uiCountsMatch && uiTotalMatch,
    profitRowsMatch,
    profitDetailSampleMatches: detailMismatches.length === 0,
    uiProfitMatches,
    profitTableVisible: profitTableRows > 0 && profitTableText.includes('订单毛利明细'),
    productionProgressConsistent: progressConsistent,
    noFakeEfficiency,
    securityOk,
    drilldownMatches,
  };

  await writeFile(
    path.join(EVIDENCE, 'A28-dashboard.json'),
    JSON.stringify(
      {
        startedAt: new Date().toISOString(),
        orderCount: stats.totalOrders,
        statusCounts: stats.byStatus,
        perStatus,
        profit: {
          salesCents: profit.salesCents,
          purchaseCents: profit.purchaseCents,
          productionCents: profit.productionCents,
          grossProfitCents: profit.grossProfitCents,
          grossMarginBasisPoints: profit.grossMarginBasisPoints,
          grossMarginPercent: profit.grossMarginPercent,
          rows: profit.byOrder.length,
        },
        production: {
          totalTasks: progress.totalTasks,
          dispatchedQuantity: progress.dispatchedQuantity,
          reportedQuantity: progress.reportedQuantity,
          progressBasisPoints: progress.progressBasisPoints,
        },
        ui: { totalText, uiTotal, uiStatuses, drilldownTags },
        emptyStateCoveredBy: emptyStateSource,
        checks,
        status: Object.values(checks).every(Boolean) ? 'PASS' : 'FAIL',
      },
      null,
      2,
    ),
  );

  console.log(JSON.stringify({ checks, status: Object.values(checks).every(Boolean) ? 'PASS' : 'FAIL' }, null, 2));
  if (Object.values(checks).some((value) => !value)) process.exitCode = 1;
} finally {
  edge.kill();
  await sleep(500);
  await rm(profile, { recursive: true, force: true }).catch(() => {});
}
