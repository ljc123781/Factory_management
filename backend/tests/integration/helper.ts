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
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    try {
      await prisma.$queryRaw`SELECT 1`;
      return;
    } catch (error) {
      lastError = error;
      // A test run can briefly exhaust local connection slots while the
      // previous worker's engine shuts down. Retry before failing the file.
      if (attempt < 3) await new Promise((resolve) => setTimeout(resolve, 500));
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
  const rows = await prisma.$queryRaw<Array<{ tablename: string }>>`
    SELECT tablename
    FROM pg_tables
    WHERE schemaname = 'public' AND tablename <> '_prisma_migrations'
  `;
  if (rows.length === 0) return;
  const tables = rows.map((row) => `"${row.tablename.replace(/"/g, '""')}"`).join(', ');
  await prisma.$executeRawUnsafe(`TRUNCATE TABLE ${tables} RESTART IDENTITY CASCADE`);
}

export interface TestServer {
  app: FastifyInstance;
  baseUrl: string;
  close(): Promise<void>;
}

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
