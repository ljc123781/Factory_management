import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import path from 'node:path';

const BASE = 'http://127.0.0.1:3000';
const PG_BIN = process.env.PG_BIN ?? 'D:/tools/pgsql/bin';
const PSQL = path.join(PG_BIN, 'psql.exe');
const EVIDENCE = path.join(process.cwd(), 'tests', 'reports', 'evidence');
const tag = Date.now().toString(36);
const requestIds = {
  loginSuccess: `a30-login-ok-${tag}`,
  success: `a30-success-${tag}`,
  failure: `a30-failure-${tag}`,
  loginFailure: `a30-login-bad-${tag}`,
};

async function json(pathname, init = {}) {
  const response = await fetch(`${BASE}${pathname}`, init);
  const body = await response.json().catch(() => null);
  return { response, body };
}

function sqlJson(sql) {
  const output = execFileSync(
    PSQL,
    ['-h', '127.0.0.1', '-p', '55432', '-U', 'postgres', '-d', 'factory_dev', '-t', '-A', '-c', sql],
    { encoding: 'utf8' },
  ).trim();
  return output ? JSON.parse(output) : [];
}

function auditRows(ids) {
  const list = ids.map((id) => `'${id.replaceAll("'", "''")}'`).join(',');
  return sqlJson(`SELECT COALESCE(json_agg(row_to_json(t)), '[]'::json) FROM (
    SELECT "id", "actorId", "action", "resourceType", "resourceId", "requestId", "result",
           "before", "after", "metadata", "createdAt"
    FROM "AuditLog" WHERE "requestId" IN (${list}) ORDER BY "createdAt" ASC
  ) t`);
}

const checks = {};
const startedAt = new Date().toISOString();

try {
  const login = await json('/api/v1/auth/login', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-request-id': requestIds.loginSuccess },
    body: JSON.stringify({ email: 'admin@factory.local', password: 'Factory123!' }),
  });
  checks.loginSuccess = login.response.status === 200;
  const cookie = login.response.headers.get('set-cookie')?.split(';')[0] ?? '';
  const adminId = login.body?.user?.id;

  const success = await json('/api/v1/customers', {
    method: 'POST',
    headers: { 'content-type': 'application/json', cookie, 'x-request-id': requestIds.success },
    body: JSON.stringify({ code: `C-A30-${tag}`, name: `A30 审计客户 ${tag}` }),
  });
  checks.successWrite = success.response.status === 201;
  checks.requestIdEchoed = success.response.headers.get('x-request-id') === requestIds.success;
  const customerId = success.body?.data?.id;

  const failure = await json('/api/v1/customers', {
    method: 'POST',
    headers: { 'content-type': 'application/json', cookie, 'x-request-id': requestIds.failure },
    body: JSON.stringify({
      code: `C-A30-BAD-${tag}`,
      name: '',
      password: 'A30-SECRET-PASSWORD',
      token: 'A30-SECRET-TOKEN',
    }),
  });
  checks.failedWriteRejected = failure.response.status === 400;
  checks.failedWriteCode = failure.body?.error?.code === 'VALIDATION_ERROR';

  const badLogin = await json('/api/v1/auth/login', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-request-id': requestIds.loginFailure },
    body: JSON.stringify({ email: 'admin@factory.local', password: 'A30-WRONG-PASSWORD' }),
  });
  checks.failedLoginRejected = badLogin.response.status === 401;

  const rows = auditRows(Object.values(requestIds));
  const byRequest = new Map(rows.map((row) => [row.requestId, row]));
  const successAudit = byRequest.get(requestIds.success);
  const failureAudit = byRequest.get(requestIds.failure);
  const loginAudit = byRequest.get(requestIds.loginSuccess);
  const loginFailureAudit = byRequest.get(requestIds.loginFailure);

  checks.successAuditFound = Boolean(successAudit);
  checks.successActorMatches = successAudit?.actorId === adminId;
  checks.successResourceMatches = successAudit?.resourceId === customerId;
  checks.successResult = successAudit?.result === 'SUCCESS';
  checks.successAction = successAudit?.action === 'customer.create';
  checks.successTimePresent = Boolean(successAudit?.createdAt);
  checks.successRequestId = successAudit?.requestId === requestIds.success;

  checks.failureAuditFound = Boolean(failureAudit);
  checks.failureActorMatches = failureAudit?.actorId === adminId;
  checks.failureResult = failureAudit?.result === 'FAILURE';
  checks.failureStatusCode = failureAudit?.metadata?.statusCode === 400;
  checks.failureErrorCode = failureAudit?.metadata?.errorCode === 'VALIDATION_ERROR';
  checks.failureNoBody = failureAudit?.before === null && failureAudit?.after === null;

  checks.loginAuditFound = loginAudit?.action === 'auth.login' && loginAudit?.result === 'SUCCESS';
  checks.loginFailureAuditFound =
    loginFailureAudit?.result === 'FAILURE' &&
    loginFailureAudit?.metadata?.statusCode === 401 &&
    loginFailureAudit?.metadata?.errorCode === 'INVALID_CREDENTIALS';

  const serialized = JSON.stringify(rows);
  checks.noPasswordInAudit = !serialized.includes('A30-SECRET-PASSWORD') && !serialized.includes('A30-WRONG-PASSWORD');
  checks.noTokenInAudit = !serialized.includes('A30-SECRET-TOKEN');
  checks.noConnectionString = !serialized.includes('postgresql://');

  const auditId = successAudit?.id;
  const countBefore = Number(sqlJson(`SELECT json_build_object('count', count(*)) FROM "AuditLog"`)?.count ?? -1);
  const tamperStatuses = [];
  if (auditId) {
    for (const method of ['PATCH', 'PUT', 'DELETE']) {
      const attempt = await fetch(`${BASE}/api/v1/audit-logs/${auditId}`, {
        method,
        headers: { 'content-type': 'application/json', cookie },
        body: JSON.stringify({ result: 'TAMPERED' }),
      });
      tamperStatuses.push(attempt.status);
    }
  }
  const countAfter = Number(sqlJson(`SELECT json_build_object('count', count(*)) FROM "AuditLog"`)?.count ?? -1);
  checks.auditMutationRejected = tamperStatuses.length === 3 && tamperStatuses.every((status) => status === 404);
  checks.auditCountUnchanged = countBefore === countAfter && countBefore > 0;

  const result = {
    startedAt,
    finishedAt: new Date().toISOString(),
    checks,
    audit: {
      success: successAudit ?? null,
      failure: failureAudit ?? null,
      loginFailure: loginFailureAudit ?? null,
    },
    tamperStatuses,
    status: Object.values(checks).every(Boolean) ? 'PASS' : 'FAIL',
  };
  await writeFile(path.join(EVIDENCE, 'A30-audit.json'), JSON.stringify(result, null, 2));
  console.log(JSON.stringify(result, null, 2));
  process.exit(result.status === 'PASS' ? 0 : 1);
} catch (error) {
  const result = {
    startedAt,
    finishedAt: new Date().toISOString(),
    checks,
    error: error instanceof Error ? (error.stack ?? error.message) : String(error),
    status: 'FAIL',
  };
  await writeFile(path.join(EVIDENCE, 'A30-audit.json'), JSON.stringify(result, null, 2));
  console.error(JSON.stringify(result, null, 2));
  process.exit(1);
}
