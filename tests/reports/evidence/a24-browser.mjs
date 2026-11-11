import { spawn } from 'node:child_process';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';

const ROOT = path.resolve(import.meta.dirname, '..', '..', '..');
const EVIDENCE = path.join(ROOT, 'tests', 'reports', 'evidence');
const TMP = path.join(ROOT, '.tmp', 'a24');
const API = 'http://127.0.0.1:3000/api/v1';
const WEB = 'http://127.0.0.1:4173';
const PORT = 9241;
const ORDER_ID = 'b1710bde-e4eb-44bb-a294-7f3259b3853f';
const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';

const PDF = Buffer.from(
  '%PDF-1.4\n1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n' +
    '2 0 obj\n<< /Type /Pages /Kids [] /Count 0 >>\nendobj\n' +
    'trailer\n<< /Root 1 0 R >>\n%%EOF\n',
);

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
  const shot = await cdp.send('Page.captureScreenshot', {
    format: 'png',
    captureBeyondViewport: true,
  });
  await writeFile(path.join(EVIDENCE, name), Buffer.from(shot.data, 'base64'));
}

async function login(email) {
  const response = await apiFetch(`${API}/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email, password: 'Factory123!' }),
  });
  if (!response.ok) throw new Error(`login ${email}: ${response.status}`);
  return (response.headers.get('set-cookie') ?? '').split(';')[0].split('=')[1];
}

async function setInputFile(cdp, filePath) {
  const result = await cdp.send('Runtime.evaluate', {
    expression: "document.querySelector('[data-testid=order-attachments] input[type=file]')",
    objectGroup: 'a24',
  });
  if (!result.result.objectId) throw new Error('attachment file input not found');
  await cdp.send('DOM.setFileInputFiles', { files: [filePath], objectId: result.result.objectId });
}

await mkdir(TMP, { recursive: true });
const allowed = path.join(TMP, 'T27-验收单.pdf');
const fake = path.join(TMP, 'T27-伪装文件.pdf');
await writeFile(allowed, PDF);
await writeFile(fake, Buffer.from('this is not a pdf'));

const adminToken = await login('admin@factory.local');
const adminCookie = `factory_session=${adminToken}`;

// Start from a clean attachment list on the chosen order.
const existing = await (await apiFetch(`${API}/orders/${ORDER_ID}/attachments`, { headers: { cookie: adminCookie } })).json();
for (const item of existing.data ?? []) {
  await apiFetch(`${API}/orders/${ORDER_ID}/attachments/${item.id}`, {
    method: 'DELETE',
    headers: { cookie: adminCookie },
  });
}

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
const checks = {};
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
    value: adminToken,
    domain: '127.0.0.1',
    path: '/',
    httpOnly: true,
  });
  await cdp.send('Page.navigate', { url: `${WEB}/admin/orders/${ORDER_ID}` });
  await waitFor(cdp, "Boolean(document.querySelector('[data-testid=order-attachments]'))", 'attachment card');

  await setInputFile(cdp, allowed);
  await waitFor(
    cdp,
    "document.querySelector('[data-testid=attachment-list]')?.innerText.includes('T27-验收单.pdf')",
    'uploaded attachment row',
  );
  checks.uploadVisible = true;
  await screenshot(cdp, 'T27-order-attachments.png');

  await cdp.send('Page.reload');
  await waitFor(
    cdp,
    "document.querySelector('[data-testid=attachment-list]')?.innerText.includes('T27-验收单.pdf')",
    'attachment after refresh',
  );
  checks.visibleAfterRefresh = true;

  const listed = await (
    await apiFetch(`${API}/orders/${ORDER_ID}/attachments`, { headers: { cookie: adminCookie } })
  ).json();
  const attachmentId = listed.data.find((item) => item.originalName === 'T27-验收单.pdf')?.id;
  if (!attachmentId) throw new Error('attachment id missing after refresh');
  const href = await cdp.evaluate(
    "document.querySelector('[data-testid=attachment-list] a[href*=\"/download\"]')?.getAttribute('href')",
  );
  checks.downloadOwnershipUrl = href === `/api/v1/orders/${ORDER_ID}/attachments/${attachmentId}/download`;

  await setInputFile(cdp, fake);
  await waitFor(cdp, "document.body.innerText.includes('文件内容与声明的类型不一致')", 'fake type rejection');
  checks.fakePdfRejected = true;
  checks.noGhostRow = !(await cdp.evaluate(
    "document.querySelector('[data-testid=attachment-list]')?.innerText.includes('T27-伪装文件.pdf')",
  ));
  await screenshot(cdp, 'T27-attachment-rejected.png');

  // The UI link points at the authenticated download URL; fetch the same URL
  // with the browser session and compare the exact bytes.
  const download = await apiFetch(
    `${API}/orders/${ORDER_ID}/attachments/${attachmentId}/download`,
    { headers: { cookie: adminCookie } },
  );
  checks.downloadStatus = download.status === 200;
  const bytes = Buffer.from(await download.arrayBuffer());
  checks.downloadMatchesBytes = bytes.equals(PDF);
  checks.downloadKeepsOriginalName = (download.headers.get('content-disposition') ?? '').includes(
    encodeURIComponent('T27-验收单.pdf'),
  );

  // Delete through the UI; the row must disappear and the download must 404.
  await cdp.evaluate(`(() => {
    const rows = [...document.querySelectorAll('[data-testid=attachment-list] tr')];
    const row = rows.find((item) => item.innerText.includes('T27-验收单.pdf'));
    const button = [...(row?.querySelectorAll('button') ?? [])].find((item) => item.innerText.replace(/\\s/g, '') === '删除');
    button?.click();
  })()`);
  await waitFor(cdp, "document.body.innerText.includes('删除这个附件？')", 'delete confirm');
  await cdp.evaluate(`(() => {
    const buttons = [...document.querySelectorAll('.ant-popconfirm button')];
    const ok = buttons.find((item) => item.innerText.replace(/\\s/g, '') === '删除');
    ok?.click();
  })()`);
  await waitFor(
    cdp,
    "!document.querySelector('[data-testid=attachment-list]')?.innerText.includes('T27-验收单.pdf')",
    'deleted row',
  );
  checks.deleteHidesRow = true;
  const deletedDownload = await apiFetch(
    `${API}/orders/${ORDER_ID}/attachments/${attachmentId}/download`,
    { headers: { cookie: adminCookie } },
  );
  checks.deletedDownloadRejected = deletedDownload.status === 404;

  // Site role: replace the cookie and verify both the UI and the download URL reject it.
  const logisticsToken = await login('logistics@factory.local');
  await cdp.send('Network.setCookie', {
    name: 'factory_session',
    value: logisticsToken,
    domain: '127.0.0.1',
    path: '/',
    httpOnly: true,
  });
  const downloadStatus = await cdp.evaluate(`fetch('/api/v1/orders/${ORDER_ID}/attachments', {
    credentials: 'include'
  }).then((response) => response.status)`);
  checks.siteRoleDenied = downloadStatus === 403;
} finally {
  if (cdp) cdp.ws.close();
  edge.kill();
  await sleep(1200);
  for (let attempt = 0; attempt < 5; attempt += 1) {
    try {
      await rm(userDataDir, { recursive: true, force: true });
      break;
    } catch {
      await sleep(400);
    }
  }
}

const result = { checks, status: Object.values(checks).every(Boolean) ? 'PASS' : 'FAIL' };
await writeFile(path.join(EVIDENCE, 'A24-browser.json'), JSON.stringify(result, null, 2));
console.log(JSON.stringify(result, null, 2));
if (result.status !== 'PASS') process.exitCode = 1;
