import { spawn } from 'node:child_process';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';

const ROOT = path.resolve(import.meta.dirname, '..', '..', '..');
const EVIDENCE = path.join(ROOT, 'tests', 'reports', 'evidence');
const API = 'http://127.0.0.1:3000/api/v1';
const WEB = 'http://127.0.0.1:4173';
const PORT = 9237;
const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';

const ids = {
  customer: '0eede45a-e369-47e2-b3e0-fa758ed57951',
  product: '50e37262-6490-4715-9409-d384064ab6a9',
  raw: '58be32c3-ffc0-4e4a-b921-d56a11ff7d8c',
  supplier: 'f94ad785-10e2-42b4-a3f6-67657e7da7db',
  department: 'd49d20f6-95aa-4b32-bf02-e57fcb682559',
};

const expectedEvents = [
  'ORDER_CREATED',
  'PURCHASE_CREATED',
  'ARRIVAL_RECORDED',
  'PRODUCTION_DISPATCHED',
  'PRODUCTION_REPORTED',
  'QC_DISPATCHED',
  'QC_RECORDED',
  'QC_PASSED',
  'PACKING_DISPATCHED',
  'PACKING_RECORDED',
  'SHIPMENT_TRIGGERED',
  'SHIPMENT_RECORDED',
  'ORDER_COMPLETED',
];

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
  const raw = response.headers.get('set-cookie') ?? '';
  const cookie = raw.split(';')[0];
  if (!cookie) throw new Error(`no cookie for ${email}`);
  return cookie;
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
  let payload = null;
  try {
    payload = text ? JSON.parse(text) : null;
  } catch {
    payload = text;
  }
  return { status: response.status, body: payload };
}

async function createLifecycleOrder() {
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
      dueDate: '2026-12-28',
      remark: `A23 时间线验收 ${stamp}`,
      items: [{ partId: ids.product, quantity: 100, unitPriceCents: 1250 }],
    },
  });
  if (orderResponse.status !== 201) throw new Error(`create order ${orderResponse.status} ${JSON.stringify(orderResponse.body)}`);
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

  const arrival = await api(`/purchase-items/${purchase.items[0].id}/arrivals`, {
    method: 'POST',
    cookie: logistics,
    headers: { 'idempotency-key': `a23-arrival-${stamp}` },
    body: { quantity: 100 },
  });
  if (arrival.status !== 201) throw new Error(`arrival ${arrival.status}`);

  const taskResponse = await api(`/orders/${order.id}/production-orders`, {
    method: 'POST',
    cookie: admin,
    body: {
      orderItemId,
      departmentId: ids.department,
      processName: '车削',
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
    headers: { 'idempotency-key': `a23-feedback-${stamp}` },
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

  const pack = await api(`/orders/${order.id}/packing-records`, {
    method: 'POST',
    cookie: packing,
    headers: { 'idempotency-key': `a23-pack-${stamp}` },
    body: { quantity: 100 },
  });
  if (pack.status !== 201) throw new Error(`packing ${pack.status}`);

  const trigger = await api(`/orders/${order.id}/trigger-shipment`, {
    method: 'POST',
    cookie: admin,
  });
  if (trigger.status !== 200) throw new Error(`trigger shipment ${trigger.status}`);

  const ship = await api(`/orders/${order.id}/shipments`, {
    method: 'POST',
    cookie: logistics,
    headers: { 'idempotency-key': `a23-ship-${stamp}` },
    body: { quantity: 100 },
  });
  if (ship.status !== 201) throw new Error(`shipment ${ship.status}`);

  return { admin, orderId: order.id, orderNo: order.orderNo };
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
    if (result.exceptionDetails) {
      throw new Error(result.exceptionDetails.exception?.description ?? 'evaluate failed');
    }
    return result.result.value;
  }

  close() {
    this.ws.close();
  }
}

async function waitFor(cdp, expression, label, timeout = 20000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    if (await cdp.evaluate(expression)) return;
    await sleep(250);
  }
  throw new Error(`timeout waiting for ${label}`);
}

async function main() {
  await mkdir(EVIDENCE, { recursive: true });
  const evidence = { startedAt: new Date().toISOString(), checks: {}, orderId: null, orderNo: null };

  const lifecycle = await createLifecycleOrder();
  evidence.orderId = lifecycle.orderId;
  evidence.orderNo = lifecycle.orderNo;
  evidence.checks.created = true;

  const timelineResponse = await api(`/orders/${lifecycle.orderId}/timeline`, { cookie: lifecycle.admin });
  if (timelineResponse.status !== 200) throw new Error(`timeline ${timelineResponse.status}`);
  const timeline = timelineResponse.body.data;
  evidence.eventTypes = timeline.events.map((event) => event.type);
  evidence.stages = timeline.stages.map((stage) => ({ key: stage.key, state: stage.state, completedAt: stage.completedAt }));
  evidence.checks.thirteenEvents = JSON.stringify(evidence.eventTypes) === JSON.stringify(expectedEvents);
  evidence.checks.electroplatingNotApplicable = timeline.stages.some(
    (stage) => stage.key === 'ELECTROPLATING' && stage.state === 'NOT_APPLICABLE',
  );
  evidence.checks.noFakeElectroplatingEvent = !timeline.events.some((event) => event.type.includes('ELECTROPLATING'));
  evidence.checks.allEventsHaveResourceAndActor = timeline.events.every(
    (event) => event.resourceType && event.resourceId && event.actor?.email && event.createdAt,
  );
  evidence.checks.actorEmails = [...new Set(timeline.events.map((event) => event.actor?.email))];
  evidence.checks.orderCompleted = timeline.order.status === 'COMPLETED';

  const patchResponse = await api(`/orders/${lifecycle.orderId}`, {
    method: 'PATCH',
    cookie: lifecycle.admin,
    body: { status: 'IN_PRODUCTION' },
  });
  evidence.checks.genericPatchStatus = patchResponse.status;
  evidence.checks.genericPatchCode = patchResponse.body?.error?.code ?? null;
  evidence.checks.genericPatchRejected =
    patchResponse.status === 409 && patchResponse.body?.error?.code === 'STATUS_CHANGE_NOT_ALLOWED';

  const userDataDir = path.join(ROOT, 'tests', 'reports', 'evidence', '.a23-edge-profile');
  await rm(userDataDir, { recursive: true, force: true });
  const edge = spawn(
    EDGE,
    [
      '--headless=new',
      '--no-sandbox',
      '--disable-gpu',
      '--disable-features=NetworkServiceSandbox',
      `--remote-debugging-port=${PORT}`,
      `--user-data-dir=${userDataDir}`,
      '--window-size=1440,2200',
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
        await sleep(500);
      }
    }
    if (!version) throw new Error('Edge DevTools did not start');

    const tab = await (await fetch(`http://127.0.0.1:${PORT}/json/new?${encodeURIComponent(`${WEB}/login`)}`, { method: 'PUT' })).json();
    cdp = new Cdp(tab.webSocketDebuggerUrl);
    await cdp.send('Page.enable');
    await cdp.send('Runtime.enable');
    await cdp.send('Emulation.setDeviceMetricsOverride', {
      width: 1440,
      height: 2200,
      deviceScaleFactor: 1,
      mobile: false,
    });
    await cdp.send('Page.navigate', { url: `${WEB}/login` });
    await waitFor(cdp, `document.querySelector('button[type="submit"]') !== null`, 'login form');

    await cdp.evaluate(`document.querySelector('button[type="submit"]').click()`);
    await waitFor(cdp, `location.pathname.startsWith('/admin')`, 'admin home');

    await cdp.send('Page.navigate', { url: `${WEB}/admin/orders/${lifecycle.orderId}` });
    await waitFor(
      cdp,
      `document.querySelector('[data-testid="order-timeline"]') !== null && document.body.innerText.includes('事件记录')`,
      'order timeline',
    );
    await sleep(1000);

    const ui = await cdp.evaluate(`(() => {
      const root = document.querySelector('[data-testid="order-timeline"]');
      const stagesRoot = root.querySelector('.order-timeline-stages');
      const steps = [...stagesRoot.children].filter((node) => node.classList.contains('ant-steps-item'));
      const tags = [...stagesRoot.querySelectorAll('.ant-tag')].map((node) => node.textContent.trim());
      const eventTypes = [...root.querySelectorAll('[data-event-type]')].map((node) => node.getAttribute('data-event-type'));
      return {
        stepCount: steps.length,
        stepTitles: steps.map((step) => step.querySelector('.ant-steps-item-title')?.innerText.trim() ?? ''),
        stageTitleCount: [...stagesRoot.querySelectorAll('.ant-steps-item-title')].length,
        tags,
        eventTypes,
        eventCount: eventTypes.length,
        hasElectroplatingLabel: stagesRoot.innerText.includes('电镀'),
        hasNotApplicable: stagesRoot.innerText.includes('不适用'),
        actorEmails: ['logistics@factory.local','pro-a@factory.local','qc@factory.local','pack@factory.local'].filter((email) => root.innerText.includes(email)),
      };
    })()`);

    evidence.ui = ui;
    evidence.checks.uiNineStages = ui.stepCount === 9;
    evidence.checks.uiThirteenEvents = ui.eventCount === 13 && JSON.stringify(ui.eventTypes) === JSON.stringify(expectedEvents);
    evidence.checks.uiElectroplatingNotApplicable = ui.hasElectroplatingLabel && ui.hasNotApplicable;
    evidence.checks.uiActorsVisible = ui.actorEmails.length === 4;

    const shot = await cdp.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true });
    await writeFile(path.join(EVIDENCE, 'T22-order-timeline.png'), Buffer.from(shot.data, 'base64'));

    const beforeMutation = await cdp.evaluate(`(() => {
      const stagesRoot = document.querySelector('[data-testid="order-timeline"] .order-timeline-stages');
      return JSON.stringify({
        steps: [...stagesRoot.children].filter((node) => node.classList.contains('ant-steps-item')).map((step) => step.querySelector('.ant-tag')?.textContent.trim() ?? ''),
        events: [...document.querySelectorAll('[data-testid="order-timeline"] [data-event-type]')].map((node) => node.getAttribute('data-event-type')),
      });
    })()`);

    await cdp.evaluate(`(() => {
      const label = document.querySelector('[data-testid="order-timeline"] .ant-steps-item-title span');
      if (label) label.textContent = '本地改名阶段';
    })()`);
    await sleep(500);

    const afterMutation = await cdp.evaluate(`(() => {
      const stagesRoot = document.querySelector('[data-testid="order-timeline"] .order-timeline-stages');
      return JSON.stringify({
        steps: [...stagesRoot.children].filter((node) => node.classList.contains('ant-steps-item')).map((step) => step.querySelector('.ant-tag')?.textContent.trim() ?? ''),
        events: [...document.querySelectorAll('[data-testid="order-timeline"] [data-event-type]')].map((node) => node.getAttribute('data-event-type')),
      });
    })()`);
    evidence.checks.labelMutationKeepsProjection = beforeMutation === afterMutation;

    const afterTimeline = await api(`/orders/${lifecycle.orderId}/timeline`, { cookie: lifecycle.admin });
    evidence.checks.apiProjectionStable = JSON.stringify(afterTimeline.body.data.stages) === JSON.stringify(timeline.stages);

    const eventsShot = await cdp.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true });
    await writeFile(path.join(EVIDENCE, 'T22-order-timeline-events.png'), Buffer.from(eventsShot.data, 'base64'));

    evidence.finishedAt = new Date().toISOString();
    evidence.status = Object.entries(evidence.checks)
      .filter(([, value]) => value === false)
      .length === 0
      ? 'PASS'
      : 'FAIL';
    await writeFile(path.join(EVIDENCE, 'A23-browser.json'), JSON.stringify(evidence, null, 2));
    console.log(JSON.stringify(evidence, null, 2));
    if (evidence.status !== 'PASS') process.exitCode = 1;
  } finally {
    cdp?.close();
    edge.kill();
    await sleep(500);
    await rm(userDataDir, { recursive: true, force: true }).catch(() => {});
  }
}

main().catch(async (error) => {
  console.error(error.stack ?? error.message);
  process.exitCode = 1;
});
