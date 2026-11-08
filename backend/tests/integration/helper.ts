import type { FastifyInstance } from 'fastify';
import { buildApp } from '../../src/app.js';
import { config } from '../../src/config.js';
import { prisma } from '../../src/common/db.js';

/**
 * Tests must never touch the development database. The config module already
 * enforces this at import time; repeat it here so the helper is safe to use
 * even if imported in a different order.
 */
export function assertTestDatabase(): void {
  if (!config.isTest) {
    throw new Error('拒绝运行：测试必须以 NODE_ENV=test 启动。');
  }
  const name = new URL(config.databaseUrl).pathname;
  if (!/_test(\?|$)/.test(name)) {
    throw new Error(`拒绝运行测试：数据库名必须以 "_test" 结尾，当前为 "${name}"。`);
  }
}

/**
 * Fail fast with an actionable message when the test database is unreachable.
 * (A plain TCP probe in a Vitest globalSetup was rejected with EACCES on this
 * machine, so the check goes through the same Prisma client the tests use.)
 */
export async function assertDatabaseReachable(): Promise<void> {
  assertTestDatabase();
  let lastError: unknown;
  for (let attempt = 1; attempt <= 20; attempt += 1) {
    try {
      await prisma.$queryRaw`SELECT 1`;
      return;
    } catch (error) {
      lastError = error;
      // A test run can briefly exhaust local connection slots while the
      // previous worker's engine shuts down. Wait up to ~10s before failing
      // the file: the first files of a full run can hit a short local outage.
      if (attempt < 20) await new Promise((resolve) => setTimeout(resolve, 500));
    }
  }
  const message = lastError instanceof Error ? lastError.message : String(lastError);
  throw new Error(
    `无法连接测试数据库（${config.databaseUrl}）：${message}\n请先运行 scripts\\start-db.cmd，并确认 DATABASE_URL_TEST 指向 *_test 库。`,
    { cause: lastError },
  );
}

/** Truncate every application table (never _prisma_migrations) in the test DB. */
export async function resetDatabase(): Promise<void> {
  assertTestDatabase();
  let lastError: unknown;
  for (let attempt = 1; attempt <= 4; attempt += 1) {
    try {
      const rows = await prisma.$queryRaw<Array<{ tablename: string }>>`
        SELECT tablename
        FROM pg_tables
        WHERE schemaname = 'public' AND tablename <> '_prisma_migrations'
      `;
      if (rows.length === 0) return;
      const tables = rows.map((row) => `"${row.tablename.replace(/"/g, '""')}"`).join(', ');
      await prisma.$executeRawUnsafe(`TRUNCATE TABLE ${tables} RESTART IDENTITY CASCADE`);
      return;
    } catch (error) {
      lastError = error;
      // Prisma can transiently fail to open its local engine/socket while the
      // previous test file is shutting down. Retry the whole reset.
      if (attempt < 4) await new Promise((resolve) => setTimeout(resolve, 500));
    }
  }
  throw lastError;
}

export interface TestServer {
  app: FastifyInstance;
  baseUrl: string;
  close(): Promise<void>;
}

let fetchRetryInstalled = false;

function networkErrorCode(error: unknown): string | undefined {
  if (!error || typeof error !== 'object') return undefined;
  const candidate = error as { code?: string; cause?: unknown };
  return candidate.code ?? networkErrorCode(candidate.cause);
}

/**
 * Windows/security software occasionally rejects a fresh loopback connection
 * with EACCES while a test file is starting up. The request never reaches the
 * ephemeral test server, so retrying the same fetch is safe for GET and for
 * requests that were rejected before the server read them.
 */
export function installLoopbackFetchRetry(): void {
  if (fetchRetryInstalled) return;
  fetchRetryInstalled = true;
  const originalFetch = globalThis.fetch.bind(globalThis);
  globalThis.fetch = async (input, init) => {
    let lastError: unknown;
    for (let attempt = 1; attempt <= 4; attempt += 1) {
      try {
        return await originalFetch(input, init);
      } catch (error) {
        lastError = error;
        const code = networkErrorCode(error);
        if (attempt === 4 || (code !== 'EACCES' && code !== 'ECONNREFUSED' && code !== 'ECONNRESET')) {
          throw error;
        }
        await new Promise((resolve) => setTimeout(resolve, 150 * attempt));
      }
    }
    throw lastError;
  };
}

installLoopbackFetchRetry();

/**
 * Start the real Fastify app on an ephemeral port so tests exercise the same
 * HTTP stack (headers, cookies, serialization) as production.
 *
 * `configure` may add fixture routes before the server starts. It exists so
 * guard tests can mount protected endpoints while still using the production
 * cookie plugin, error handler and session resolution.
 */
export async function startTestServer(configure?: (app: FastifyInstance) => void): Promise<TestServer> {
  await assertDatabaseReachable();
  const app = buildApp({ logger: false });
  configure?.(app);
  await app.listen({ port: 0, host: '127.0.0.1' });
  const address = app.server.address();
  if (!address || typeof address === 'string') {
    await app.close();
    throw new Error('failed to determine test server port');
  }
  return {
    app,
    baseUrl: `http://127.0.0.1:${address.port}`,
    close: () => app.close(),
  };
}
