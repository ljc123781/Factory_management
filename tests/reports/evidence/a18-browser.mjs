import { spawn } from 'node:child_process';
import { rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';

const ROOT = path.resolve(import.meta.dirname, '..', '..', '..');
const EVIDENCE = path.join(ROOT, 'tests', 'reports', 'evidence');
const API = 'http://127.0.0.1:3000/api/v1';
const WEB = 'http://127.0.0.1:4173';
const PORT = 9239;
const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
let PART_CODE;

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

async function screenshot(cdp, name, beyond = true) {
  const shot = await cdp.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: beyond });
  await writeFile(path.join(EVIDENCE, name), Buffer.from(shot.data, 'base64'));
}

async function login() {
  const response = await apiFetch(`${API}/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email: 'admin@factory.local', password: 'Factory123!' }),
  });
  if (!response.ok) throw new Error(`login ${response.status}`);
  return (response.headers.get('set-cookie') ?? '').split(';')[0].split('=')[1];
}

const token = await login();
const partList = await (
  await apiFetch(`${API}/inventory/parts?page=1&pageSize=20`, {
    headers: { cookie: `factory_session=${token}` },
  })
).json();
const zeroPart = partList.data?.find((item) => Number(item.quantity) === 0);
PART_CODE = zeroPart?.partCode;
if (!PART_CODE) throw new Error('no zero-stock part available for A18');
const userDataDir = path.join(EVIDENCE, `.t24-edge-profile-${Date.now()}`);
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
const checks = {};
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

  const tab = await (await fetch(`http://127.0.0.1:${PORT}/json/new?about:blank`, { method: 'PUT' })).json();
  cdp = new Cdp(tab.webSocketDebuggerUrl);
  await cdp.send('Page.enable');
  await cdp.send('Runtime.enable');
  await cdp.send('Network.enable');
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 1200, deviceScaleFactor: 1, mobile: false });
  await cdp.send('Network.setCookie', {
    name: 'factory_session',
    value: token,
    domain: '127.0.0.1',
    path: '/',
    httpOnly: true,
  });
  await cdp.send('Page.navigate', { url: `${WEB}/admin/inventory` });
  await waitFor(cdp, "Boolean(document.querySelector('[data-testid=inventory-page]'))", 'inventory page');
  await waitFor(cdp, `document.body.innerText.includes('${PART_CODE}')`, 'part row');

  const rowQty = async (code) =>
    cdp.evaluate(`(() => {
      const row = [...document.querySelectorAll('tbody tr')].find((item) => item.innerText.includes(${JSON.stringify(code)}));
      return row ? Number(row.querySelectorAll('td')[4]?.innerText.replace(/\\D/g, '')) : NaN;
    })()`);

  const clickRowAction = async (code, label) => {
    const clicked = await cdp.evaluate(`(() => {
      const row = [...document.querySelectorAll('tbody tr')].find((item) => item.innerText.includes(${JSON.stringify(code)}));
      const button = [...(row?.querySelectorAll('button') ?? [])].find((item) => item.innerText.replace(/\\s/g, '') === ${JSON.stringify(label)});
      button?.click();
      return Boolean(button);
    })()`);
    if (!clicked) throw new Error(`row action not found: ${code} ${label}`);
  };

  const setField = async (selector, value, type) => {
    await cdp.evaluate(`(() => {
      const modal = [...document.querySelectorAll('[data-testid=inventory-adjust-modal]')].find((item) => item.getClientRects().length);
      const element = modal?.querySelector(${JSON.stringify(selector)});
      if (!element) throw new Error('missing field ' + ${JSON.stringify(selector)});
      const prototype = ${type === 'textarea' ? 'window.HTMLTextAreaElement.prototype' : 'window.HTMLInputElement.prototype'};
      Object.getOwnPropertyDescriptor(prototype, 'value').set.call(element, ${JSON.stringify(String(value))});
      element.dispatchEvent(new Event('input', { bubbles: true }));
      return true;
    })()`);
  };

  const clickButton = async (text) => {
    const clicked = await cdp.evaluate(`(() => {
      const button = [...document.querySelectorAll('button')]
        .filter((item) => item.getClientRects().length)
        .find((item) => item.innerText.replace(/\\s/g, '') === ${JSON.stringify(text)});
      button?.click();
      return Boolean(button);
    })()`);
    if (!clicked) throw new Error(`button not found: ${text}`);
  };

  const openAdjust = async () => {
    await clickRowAction(PART_CODE, '调整');
    await waitFor(cdp, "Boolean(document.querySelector('#delta'))", 'adjust modal');
  };

  const waitQty = async (code, expected, label, column = 4) => {
    await waitFor(
      cdp,
      `(() => {
        const row = [...document.querySelectorAll('tbody tr')].find((item) => item.innerText.includes(${JSON.stringify(code)}));
        return Number(row?.querySelectorAll('td')[${column}]?.innerText.replace(/\\D/g, '')) === ${expected};
      })()`,
      label,
    );
  };

  const submitAdjust = async (delta, reason, { expectSuccess = true } = {}) => {
    await setField('#delta', delta, 'input');
    await setField('#reason', reason, 'textarea');
    await clickButton('确认调整');
    if (expectSuccess) {
      await waitFor(cdp, "!document.body.innerText.includes('调整配件库存')", 'modal close');
    }
  };

  const closeModal = async () => {
    await cdp.evaluate("document.querySelector('[data-testid=inventory-adjust-modal] .ant-modal-close')?.click()");
    await sleep(300);
  };

  const baseline = await rowQty(PART_CODE);
  checks.partStartsAtZero = baseline === 0;
  checks.manualNoticeVisible = await cdp.evaluate("document.body.innerText.includes('不随到货、生产、包装或发货自动变化')");

  await screenshot(cdp, 'T24-inventory-parts.png');

  await openAdjust();
  checks.adjustModalVisible = await cdp.evaluate("document.body.innerText.includes('调整配件库存')");
  await screenshot(cdp, 'T24-inventory-adjust.png', false);
  await submitAdjust(10, 'A18 配件入库');
  await waitQty(PART_CODE, 10, 'part +10');
  checks.partPlus10 = (await rowQty(PART_CODE)) === 10;

  await openAdjust();
  await submitAdjust(-3, 'A18 配件出库');
  await waitQty(PART_CODE, 7, 'part -3');
  checks.partMinus3 = (await rowQty(PART_CODE)) === 7;

  await openAdjust();
  await submitAdjust(-8, 'A18 配件超扣', { expectSuccess: false });
  await waitFor(cdp, "document.body.innerText.includes('库存不足')", 'insufficient message');
  checks.partInsufficientRejected = (await rowQty(PART_CODE)) === 7;
  await closeModal();

  await openAdjust();
  await clickButton('确认调整');
  await waitFor(cdp, "document.body.innerText.includes('调整数量不能为 0')", 'zero validation');
  checks.partZeroRejected = (await rowQty(PART_CODE)) === 7;
  await closeModal();

  const partInfo = await (
    await apiFetch(`${API}/inventory/parts?search=${encodeURIComponent(PART_CODE)}`, {
      headers: { cookie: `factory_session=${token}` },
    })
  ).json();
  const partInventoryId = partInfo.data?.[0]?.inventoryId;
  const partLogs = await (
    await apiFetch(`${API}/inventory/parts/${partInventoryId}/logs?page=1&pageSize=10`, {
      headers: { cookie: `factory_session=${token}` },
    })
  ).json();
  const partLogEntries = partLogs.data ?? [];
  checks.partLogRows = partLogEntries.length >= 2;
  checks.partLogBeforeAfter = partLogEntries.some(
    (item) => item.before === 10 && item.delta === -3 && item.after === 7,
  );
  checks.partLogHasReason = partLogEntries.some(
    (item) => item.reason === 'A18 配件出库' && item.actor?.email === 'admin@factory.local',
  );

  await cdp.evaluate(`(() => {
    const tab = [...document.querySelectorAll('.ant-segmented-item-label')].find((item) => item.innerText.includes('成品库存'));
    tab?.click();
    return Boolean(tab);
  })()`);
  await waitFor(cdp, "document.body.innerText.includes('新建成品库存')", 'product tab');

  const productName = `A18验收成品${Date.now().toString().slice(-6)}`;
  await clickButton('新建成品库存');
  await waitFor(cdp, "Boolean(document.querySelector('#productName'))", 'new product modal');
  await setField('#productName', productName, 'input');
  await setField('#productSpec', '验收规格', 'input');
  await setField('#delta', 10, 'input');
  await setField('#reason', 'A18 成品入库', 'textarea');
  await clickButton('确认调整');
  await waitFor(cdp, "!document.querySelector('#productName')", 'product create modal close');
  await waitFor(cdp, `document.body.innerText.includes(${JSON.stringify(productName)})`, 'product row');
  await waitQty(productName, 10, 'product +10', 3);
  const productQty = async () =>
    cdp.evaluate(`(() => {
      const row = [...document.querySelectorAll('tbody tr')].find((item) => item.innerText.includes(${JSON.stringify(productName)}));
      return row ? Number(row.querySelectorAll('td')[3]?.innerText.replace(/\\D/g, '')) : NaN;
    })()`);
  checks.productPlus10 = (await productQty()) === 10;

  await cdp.evaluate(`(() => {
    const row = [...document.querySelectorAll('tbody tr')].find((item) => item.innerText.includes(${JSON.stringify(productName)}));
    const button = [...(row?.querySelectorAll('button') ?? [])].find((item) => item.innerText.replace(/\\s/g, '') === '调整');
    button?.click();
    return Boolean(button);
  })()`);
  await waitFor(cdp, "Boolean(document.querySelector('#delta'))", 'product adjust modal');
  await setField('#delta', -3, 'input');
  await setField('#reason', 'A18 成品出库', 'textarea');
  await clickButton('确认调整');
  await waitQty(productName, 7, 'product -3', 3);
  checks.productMinus3 = (await productQty()) === 7;

  const productList = await (
    await apiFetch(`${API}/inventory/products?search=${encodeURIComponent(productName)}`, {
      headers: { cookie: `factory_session=${token}` },
    })
  ).json();
  const product = productList.data?.find((item) => item.productName === productName);
  const productLogs = await (
    await apiFetch(`${API}/inventory/products/${product?.inventoryId}/logs?page=1&pageSize=10`, {
      headers: { cookie: `factory_session=${token}` },
    })
  ).json();
  const productLogEntries = productLogs.data ?? [];
  checks.productLogRows = productLogEntries.length >= 2;
  checks.productLogShowsActor = productLogEntries.every((item) => item.actor?.email === 'admin@factory.local');
  await screenshot(cdp, 'T24-inventory-products.png');

  const evidence = {
    startedAt: new Date().toISOString(),
    partCode: PART_CODE,
    productName,
    checks,
    status: Object.values(checks).every(Boolean) ? 'PASS' : 'FAIL',
  };
  await writeFile(path.join(EVIDENCE, 'A18-browser.json'), JSON.stringify(evidence, null, 2));
  console.log(JSON.stringify(evidence, null, 2));
  if (evidence.status !== 'PASS') process.exitCode = 1;
} finally {
  cdp?.ws.close();
  edge.kill();
  await sleep(500);
  await rm(userDataDir, { recursive: true, force: true }).catch(() => undefined);
}
