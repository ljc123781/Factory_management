# T03 记录：后端骨架、配置校验、统一错误、health/ready

- 记录 ID：T03-20261104
- 需求/场景：R25（服务端校验、真实错误）、R26（环境交付）
- 执行时间：2026-11-04 22:05–22:15（Asia/Shanghai）
- 环境：Node v24.21.0，TypeScript 7.0.2，Fastify 5.12.8，Prisma 6.19.3，PostgreSQL 17.6（`factory_dev`/`factory_test`）

## 实现

- `src/config.ts`：zod 启动校验；缺 `DATABASE_URL` 或 `SESSION_SECRET` 时打印变量名并退出；`NODE_ENV=test` 必须提供 `DATABASE_URL_TEST` 且库名以 `_test` 结尾。
- `src/common/errors.ts`：`AppError`、统一错误体 `{error:{code,message,details?},requestId}`；ZodError → 400；未知错误 → 500，不泄露堆栈/SQL/路径。
- `src/app.ts`：cookie/cors/multipart 注册、`x-request-id` 生成与回显、`/api/v1/health`、`/api/v1/ready`。
- `src/server.ts`：监听 `127.0.0.1:3000`，SIGINT/SIGTERM 优雅退出。
- `prisma/schema.prisma`：初始 `AppMeta` 表；迁移 `20261104141209_init` 已应用到 dev，并用 `migrate deploy` 应用到 test。

## 验证

```text
pnpm --filter @factory/backend typecheck   → exit 0
pnpm --filter @factory/backend test        → 3 passed (health/ready/404)
GET /api/v1/health → 200 {"status":"ok","version":"0.1.0","uptimeSeconds":7}
GET /api/v1/ready  → 200 {"status":"ready","database":"up"}
```

未知路由返回 `ROUTE_NOT_FOUND` + requestId，响应中无堆栈。

## 环境限制（重要）

本机 DSH 沙箱会拦截子进程管道，导致以下命令在受限终端中报 `EPERM`：Prisma CLI（schema engine）、Vitest/Vite（配置解析）、tsx/esbuild（TypeScript 运行）。这些命令需在普通终端或具备完全权限的终端执行。应用本身不依赖该权限。

## 未完成 / 下一步

- T04 前端骨架；T05 幂等/审计/测试夹具。
- 尚未添加认证与业务表（T06 起）。
