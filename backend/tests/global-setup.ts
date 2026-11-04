import net from 'node:net';

function loadEnv(): void {
  for (const candidate of ['.env', '../.env']) {
    try {
      process.loadEnvFile(candidate);
      return;
    } catch {
      // try next
    }
  }
}

function waitForPort(host: string, port: number, timeoutMs = 2000): Promise<void> {
  return new Promise((resolve, reject) => {
    const socket = net.connect({ host, port });
    const fail = (message: string) => {
      socket.destroy();
      reject(new Error(message));
    };
    socket.setTimeout(timeoutMs);
    socket.once('connect', () => {
      socket.end();
      resolve();
    });
    socket.once('timeout', () =>
      fail(`连接测试数据库超时（${host}:${port}）。数据库可能未启动，请先运行 scripts\\start-db.cmd。`),
    );
    socket.once('error', (error) =>
      fail(`无法连接测试数据库（${host}:${port}）：${error.message}。请先运行 scripts\\start-db.cmd。`),
    );
  });
}

/**
 * Fail fast with an actionable message when PostgreSQL is down, instead of letting
 * every test fail with a Prisma connection error.
 */
export default async function globalSetup(): Promise<void> {
  loadEnv();
  const rawUrl = process.env.DATABASE_URL_TEST;
  if (!rawUrl) {
    throw new Error('DATABASE_URL_TEST 未配置。请复制 .env.example 为 .env 并填写测试库地址。');
  }
  const url = new URL(rawUrl);
  if (!/_test(\?|$)/.test(url.pathname)) {
    throw new Error(`拒绝运行测试：数据库名必须以 "_test" 结尾，当前为 "${url.pathname}"。`);
  }
  await waitForPort(url.hostname, Number(url.port || 5432));
}
