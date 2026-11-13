import { execFileSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..', '..', '..');
const BACKEND = path.join(ROOT, 'backend');
const EVIDENCE = path.join(ROOT, 'tests', 'reports', 'evidence');
const PG_BIN = 'D:\\tools\\pgsql\\bin';
const PSQL = path.join(PG_BIN, 'psql.exe');
const PG_DUMP = path.join(PG_BIN, 'pg_dump.exe');
const PRISMA = path.join(BACKEND, 'node_modules', 'prisma', 'build', 'index.js');
const VITE = path.join(ROOT, 'frontend', 'node_modules', 'vite', 'bin', 'vite.js');
const CLEAN_DB = 'factory_clean_t33';
const RESTORE_DB = 'factory_restore_t33';
const CLEAN_UPLOADS = path.join(BACKEND, '.tmp', 't33-clean-uploads');
const RESTORE_UPLOADS = path.join(BACKEND, '.tmp', 't33-restore-uploads');
const API_PORT = 3101;
const RESTORE_PORT = 3102;
const PREVIEW_PORT = 4174;
const CLEAN_URL = `postgresql://postgres@127.0.0.1:55432/${CLEAN_DB}?schema=public`;
const RESTORE_URL = `postgresql://postgres@127.0.0.1:55432/${RESTORE_DB}?schema=public`;
const PDF = Buffer.from(
  '%PDF-1.4\n1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n2 0 obj\n<< /Type /Pages /Kids [] /Count 0 >>\nendobj\ntrailer\n<< /Root 1 0 R >>\n%%EOF\n',
);

const checks = {};
const notes = [];
const children = new Set();
let api = null;
let preview = null;
let backupDir = '';

function note(message) {
  notes.push(message);
  console.log(message);
}

function check(name, value) {
  checks[name] = Boolean(value);
  if (!value) throw new Error(`check failed: ${name}`);
}

function psql(database, sql) {
  return execFileSync(
    PSQL,
    ['-h', '127.0.0.1', '-p', '55432', '-U', 'postgres', '-d', database, '-v', 'ON_ERROR_STOP=1', '-tA', '-f', '-'],
    { input: sql, encoding: 'utf8' },
  ).trim();
}

function scalar(database, sql) {
  return execFileSync(
    PSQL,
    ['-h', '127.0.0.1', '-p', '55432', '-U', 'postgres', '-d', database, '-v', 'ON_ERROR_STOP=1', '-tA', '-c', sql],
    { encoding: 'utf8' },
  ).trim();
}

async function waitFor(url, timeoutMs = 30000) {
  const started = Date.now();
  let last;
  while (Date.now() - started < timeoutMs) {
    try {
      const response = await fetch(url);
      if (response.ok) return response;
      last = `HTTP ${response.status}`;
    } catch (error) {
      last = error.message;
    }
    await new Promise((resolve) => setTimeout(resolve, 400));
  }
  throw new Error(`timed out waiting for ${url}: ${last}`);
}

function startApi(port, databaseUrl, uploadDir, label) {
  const logPath = path.join(BACKEND, '.tmp', `t33-api-${port}.log`);
  fs.mkdirSync(path.dirname(logPath), { recursive: true });
  const fd = fs.openSync(logPath, 'a');
  const child = spawn(process.execPath, ['--import', 'tsx', 'src/server.ts'], {
    cwd: BACKEND,
    env: {
      ...process.env,
      NODE_ENV: 'development',
      PORT: String(port),
      HOST: '127.0.0.1',
      DATABASE_URL: databaseUrl,
      UPLOAD_DIR: uploadDir,
      CORS_ORIGINS: `http://127.0.0.1:${PREVIEW_PORT}`,
    },
    stdio: ['ignore', fd, fd],
    windowsHide: true,
  });
  children.add(child);
  child.on('exit', () => children.delete(child));
  note(`started ${label} API on ${port} (pid ${child.pid})`);
  return child;
}

function startPreview() {
  const logPath = path.join(BACKEND, '.tmp', `t33-preview-${PREVIEW_PORT}.log`);
  fs.mkdirSync(path.dirname(logPath), { recursive: true });
  const fd = fs.openSync(logPath, 'a');
  const child = spawn(process.execPath, [VITE, 'preview', '--port', String(PREVIEW_PORT), '--strictPort'], {
    cwd: path.join(ROOT, 'frontend'),
    env: { ...process.env, VITE_API_PROXY: `http://127.0.0.1:${API_PORT}` },
    stdio: ['ignore', fd, fd],
    windowsHide: true,
  });
  children.add(child);
  child.on('exit', () => children.delete(child));
  note(`started preview on ${PREVIEW_PORT} (pid ${child.pid})`);
  return child;
}

async function stop(child, label) {
  if (!child || child.exitCode !== null) return;
  await new Promise((resolve) => {
    const timer = setTimeout(resolve, 5000);
    child.once('exit', () => {
      clearTimeout(timer);
      resolve();
    });
    child.kill('SIGTERM');
  });
  note(`stopped ${label}`);
}

async function login(port) {
  const response = await fetch(`http://127.0.0.1:${port}/api/v1/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email: 'admin@factory.local', password: 'Factory123!' }),
  });
  if (response.status !== 200) throw new Error(`login failed: HTTP ${response.status} ${await response.text()}`);
  const cookies = response.headers.getSetCookie?.() ?? [response.headers.get('set-cookie') ?? ''];
  return cookies[0].split(';')[0];
}

async function apiCall(port, cookie, method, url, body) {
  const response = await fetch(`http://127.0.0.1:${port}/api/v1${url}`, {
    method,
    headers: {
      ...(cookie ? { cookie } : {}),
      ...(body && !(body instanceof FormData) ? { 'content-type': 'application/json' } : {}),
    },
    body: body instanceof FormData ? body : body ? JSON.stringify(body) : undefined,
  });
  const text = await response.text();
  let parsed = null;
  try {
    parsed = text ? JSON.parse(text) : null;
  } catch {
    parsed = text;
  }
  if (!response.ok) throw new Error(`${method} ${url} -> HTTP ${response.status}: ${text.slice(0, 400)}`);
  return { response, data: parsed, text };
}

async function createDemoData(port) {
  const cookie = await login(port);
  const customer = (await apiCall(port, cookie, 'POST', '/customers', {
    code: 'T33-CUS', name: 'T33 备份恢复客户', contactName: 'T33 联系人', phone: '13800003333',
  })).data.data;
  const supplier = (await apiCall(port, cookie, 'POST', '/suppliers', {
    code: 'T33-SUP', name: 'T33 备份恢复供应商', contactName: 'T33 供应商', phone: '13900003333',
  })).data.data;
  const part = (await apiCall(port, cookie, 'POST', '/parts', {
    code: 'T33-PART', name: 'T33 备份恢复产品', spec: 'T33-SPEC', unit: '件',
  })).data.data;
  const order = (await apiCall(port, cookie, 'POST', '/orders', {
    customerId: customer.id,
    dueDate: '2026-12-31',
    remark: 'T33 备份恢复演练',
    items: [{ partId: part.id, quantity: 100, unitPriceCents: 1250 }],
  })).data.data;

  const form = new FormData();
  form.append('file', new Blob([PDF], { type: 'application/pdf' }), 'T33-备份附件.pdf');
  await apiCall(port, cookie, 'POST', `/orders/${order.id}/attachments`, form);
  const attachments = (await apiCall(port, cookie, 'GET', `/orders/${order.id}/attachments`)).data.data;
  return { cookie, customer, supplier, part, order, attachment: attachments[0] };
}

async function downloadAttachment(port, cookie, orderId, attachmentId) {
  const response = await fetch(`http://127.0.0.1:${port}/api/v1/orders/${orderId}/attachments/${attachmentId}/download`, {
    headers: { cookie },
  });
  if (!response.ok) throw new Error(`download failed: HTTP ${response.status}`);
  const bytes = Buffer.from(await response.arrayBuffer());
  return { bytes, headers: response.headers };
}

function sha256(buffer) {
  return createHash('sha256').update(buffer).digest('hex');
}

async function runPowerShell(script, args) {
  return execFileSync('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', path.join(ROOT, 'scripts', script), ...args], {
    cwd: ROOT,
    encoding: 'utf8',
    maxBuffer: 10 * 1024 * 1024,
  });
}

const report = {
  startedAt: new Date().toISOString(),
  versions: {
    node: process.version,
    pgDump: execFileSync(PG_DUMP, ['--version'], { encoding: 'utf8' }).trim(),
  },
  cleanDatabase: CLEAN_DB,
  restoreDatabase: RESTORE_DB,
  checks,
  notes,
};

try {
  fs.rmSync(CLEAN_UPLOADS, { recursive: true, force: true });
  fs.rmSync(RESTORE_UPLOADS, { recursive: true, force: true });
  fs.mkdirSync(CLEAN_UPLOADS, { recursive: true });
  fs.mkdirSync(RESTORE_UPLOADS, { recursive: true });
  fs.mkdirSync(EVIDENCE, { recursive: true });

  note('creating an isolated clean database');
  psql('postgres', `
    SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = '${CLEAN_DB}' AND pid <> pg_backend_pid();
    DROP DATABASE IF EXISTS "${CLEAN_DB}";
    CREATE DATABASE "${CLEAN_DB}";
  `);

  note('applying migrations to the clean database');
  execFileSync(process.execPath, [PRISMA, 'migrate', 'deploy'], {
    cwd: BACKEND,
    env: { ...process.env, DATABASE_URL: CLEAN_URL },
    stdio: 'pipe',
    encoding: 'utf8',
  });
  const migrationCount = scalar(CLEAN_DB, 'SELECT count(*) FROM _prisma_migrations WHERE finished_at IS NOT NULL');
  report.migrationCount = Number(migrationCount);
  check('cleanMigrationsApplied', Number(migrationCount) === 25);

  note('seeding identity data into the clean database');
  const seedOutput = execFileSync(process.execPath, ['--import', 'tsx', 'prisma/seed.ts'], {
    cwd: BACKEND,
    env: { ...process.env, DATABASE_URL: CLEAN_URL, SEED_CONFIRM_DATABASE: CLEAN_DB },
    stdio: 'pipe',
    encoding: 'utf8',
  });
  report.seedOutput = seedOutput.trim().split(/\r?\n/).slice(-2);

  api = startApi(API_PORT, CLEAN_URL, CLEAN_UPLOADS, 'clean');
  await waitFor(`http://127.0.0.1:${API_PORT}/api/v1/health`);
  const created = await createDemoData(API_PORT);
  report.order = { id: created.order.id, orderNo: created.order.orderNo, totalAmountCents: created.order.totalAmountCents };
  report.attachment = { id: created.attachment.id, originalName: created.attachment.originalName, sizeBytes: created.attachment.sizeBytes };
  const firstDownload = await downloadAttachment(API_PORT, created.cookie, created.order.id, created.attachment.id);
  report.attachment.sha256 = sha256(firstDownload.bytes);
  check('cleanOrderCreated', created.order.totalAmountCents === 125000);
  check('cleanAttachmentUploaded', firstDownload.bytes.length === PDF.length);

  const beforeCounts = {
    orders: Number(scalar(CLEAN_DB, 'SELECT count(*) FROM "Order";')),
    attachments: Number(scalar(CLEAN_DB, 'SELECT count(*) FROM "OrderAttachment" WHERE "deletedAt" IS NULL;')),
    revenue: Number(scalar(CLEAN_DB, 'SELECT COALESCE(sum(quantity * "unitPriceCents"), 0) FROM "OrderItem";')),
  };
  report.cleanCounts = beforeCounts;
  check('cleanCounts', beforeCounts.orders === 1 && beforeCounts.attachments === 1 && beforeCounts.revenue === 125000);

  note('stopping and restarting the clean API to test persistence');
  await stop(api, 'clean API');
  api = startApi(API_PORT, CLEAN_URL, CLEAN_UPLOADS, 'clean restart');
  await waitFor(`http://127.0.0.1:${API_PORT}/api/v1/health`);
  const secondCookie = await login(API_PORT);
  const reordered = (await apiCall(API_PORT, secondCookie, 'GET', `/orders/${created.order.id}`)).data.data;
  const reattachments = (await apiCall(API_PORT, secondCookie, 'GET', `/orders/${created.order.id}/attachments`)).data.data;
  const secondDownload = await downloadAttachment(API_PORT, secondCookie, created.order.id, created.attachment.id);
  check('orderVisibleAfterRestart', reordered.orderNo === created.order.orderNo && reordered.totalAmountCents === 125000);
  check('attachmentVisibleAfterRestart', reattachments.length === 1 && sha256(secondDownload.bytes) === report.attachment.sha256);
  report.restart = { orderNo: reordered.orderNo, totalAmountCents: reordered.totalAmountCents, attachmentCount: reattachments.length };

  note('stopping the API before the consistent backup');
  await stop(api, 'clean API before backup');
  api = null;

  const backupOutput = await runPowerShell('backup.ps1', ['-Database', CLEAN_DB, '-UploadDir', CLEAN_UPLOADS, '-OutRoot', 'D:\\data\\factory-backups']);
  const match = backupOutput.match(/BACKUP_DIR=(.+)$/m);
  if (!match) throw new Error(`backup did not report BACKUP_DIR:\n${backupOutput}`);
  backupDir = match[1].trim();
  report.backupDir = backupDir;
  const manifest = JSON.parse(await fsp.readFile(path.join(backupDir, 'manifest.json'), 'utf8'));
  report.backup = {
    createdAt: manifest.createdAt,
    databaseBytes: manifest.databaseDump.bytes,
    uploadFiles: manifest.uploads.fileCount,
    uploadBytes: manifest.uploads.totalBytes,
  };
  check('backupManifest', manifest.database === CLEAN_DB && manifest.uploads.fileCount === 1);
  check('backupIncludesAttachment', manifest.uploads.files[0].path.includes(created.attachment.id) || manifest.uploads.files[0].path.endsWith('.pdf'));

  note('restoring the backup into a different isolated database');
  const restoreOutput = await runPowerShell('restore.ps1', [
    '-BackupDir', backupDir,
    '-TargetDatabase', RESTORE_DB,
    '-TargetUploadDir', RESTORE_UPLOADS,
    '-Force',
  ]);
  const restoreResultPath = path.join(EVIDENCE, 'T33-restore-result.json');
  const restoreResult = JSON.parse(await fsp.readFile(restoreResultPath, 'utf8'));
  report.restore = restoreResult;
  check('restoreOrders', restoreResult.counts.orders === 1);
  check('restoreAttachments', restoreResult.counts.activeAttachments === 1);
  check('restoreRevenue', restoreResult.counts.lineAmountCents === 125000);
  check('restoreUploadFiles', restoreResult.uploads.fileCount === 1);

  note('starting an API against the restored database and upload tree');
  api = startApi(RESTORE_PORT, RESTORE_URL, RESTORE_UPLOADS, 'restored');
  await waitFor(`http://127.0.0.1:${RESTORE_PORT}/api/v1/health`);
  const restoreCookie = await login(RESTORE_PORT);
  const restoredOrder = (await apiCall(RESTORE_PORT, restoreCookie, 'GET', `/orders/${created.order.id}`)).data.data;
  const restoredAttachments = (await apiCall(RESTORE_PORT, restoreCookie, 'GET', `/orders/${created.order.id}/attachments`)).data.data;
  const restoredDownload = await downloadAttachment(RESTORE_PORT, restoreCookie, created.order.id, restoredAttachments[0].id);
  check('restoredOrderReadable', restoredOrder.orderNo === created.order.orderNo && restoredOrder.totalAmountCents === 125000);
  check('restoredAttachmentDownloadable', sha256(restoredDownload.bytes) === report.attachment.sha256);
  report.restoredRead = { orderNo: restoredOrder.orderNo, totalAmountCents: restoredOrder.totalAmountCents, attachmentCount: restoredAttachments.length };

  const sourceAfterRestore = {
    orders: Number(scalar(CLEAN_DB, 'SELECT count(*) FROM "Order";')),
    attachments: Number(scalar(CLEAN_DB, 'SELECT count(*) FROM "OrderAttachment" WHERE "deletedAt" IS NULL;')),
  };
  report.sourceAfterRestore = sourceAfterRestore;
  check('sourceDatabaseUnchanged', sourceAfterRestore.orders === 1 && sourceAfterRestore.attachments === 1);

  report.checks = checks;
  report.status = 'PASS';
  report.finishedAt = new Date().toISOString();
} catch (error) {
  report.status = 'FAIL';
  report.error = error?.stack ?? String(error);
  report.checks = checks;
  report.finishedAt = new Date().toISOString();
  process.exitCode = 1;
} finally {
  if (api) await stop(api, 'final API');
  if (preview) await stop(preview, 'preview');
  await fsp.writeFile(path.join(EVIDENCE, 'A33-A34-drill.json'), JSON.stringify(report, null, 2), 'utf8');
  console.log(JSON.stringify(report, null, 2));
}
