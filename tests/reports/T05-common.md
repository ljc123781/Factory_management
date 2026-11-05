# T05 记录：公共机制与测试基建

- 日期：2026-11-05（Asia/Shanghai）
- 范围：幂等执行器、审计写入器、金额工具、真实 HTTP 测试夹具
- 结论：**通过**。后端 28 项测试全部通过，typecheck 通过，测试库守卫有效。

## 1. 数据模型与迁移

新增两张表（`backend/prisma/schema.prisma`）：

| 表 | 关键列 | 约束/索引 |
| --- | --- | --- |
| `IdempotencyRecord` | scope、key、actorId、resourceId、requestHash、status、responseStatus、responseBody、expiresAt | `@@unique([scope, key])`、`@@index([expiresAt])` |
| `AuditLog` | actorId、action、resourceType、resourceId、requestId、result、before、after、metadata、ip | (resourceType, resourceId, createdAt)、(actorId, createdAt)、(createdAt) |

迁移：`backend/prisma/migrations/20261105042117_t05_common/`，已应用：

```powershell
# factory_dev
node --env-file=../.env ./node_modules/prisma/build/index.js migrate deploy
# factory_test（显式覆盖 URL）
$env:DATABASE_URL='postgresql://postgres@127.0.0.1:55432/factory_test?schema=public'
node --env-file=../.env ./node_modules/prisma/build/index.js migrate deploy
```

`_prisma_migrations` 中已存在 `20261105042117_t05_common`，Prisma Client 6.19.3 重新生成。

## 2. 实现要点

- `src/common/idempotency.ts`
  - 先 `INSERT ... ON CONFLICT ("scope","key") DO NOTHING` 抢占，再在**同一事务**内执行业务并写回响应；并发同键只有一个请求真正执行。
  - 同键同请求体：重放已存响应（`replayed=true`）；同键异请求体：409 `IDEMPOTENCY_KEY_REUSED`；未完成：409 `IDEMPOTENCY_IN_PROGRESS`。
  - 请求哈希包含 `scope + resourceId + body`，body 先经 `canonicalize`（键排序、数组保序）；处理失败整事务回滚，键自动释放，可安全重试。
  - 过期键在同一事务内先删除再抢占，避免“过期即永久占用”。
- `src/common/audit.ts`
  - `writeAudit(db, entry)` 可传入事务客户端；`before/after/metadata` 统一脱敏（pass/secret/token/authorization/cookie/session/salt/credential/api-key 等），深度 8、数组 100、字符串 2000 截断，循环引用标记。
- `src/common/money.ts`
  - 全链路整数分；`yuanToCents` 拒绝超过 2 位小数、非有限值、越界；`formatCents` 千分位与负号；`grossMarginBp` 收入 ≤ 0 返回 `null`。
- `src/common/json.ts`
  - 稳定序列化用于哈希；拒绝 bigint、NaN/Infinity、循环引用。

## 3. 测试基建

`tests/integration/helper.ts`：

- `assertTestDatabase()`：`NODE_ENV=test` 且库名以 `_test` 结尾，否则 `console.error` 后退出（config 层同样拦截）。
- `assertDatabaseReachable()`：用 Prisma `SELECT 1` 探测，失败抛中文可操作错误。
- `resetDatabase()`：`TRUNCATE` 除 `_prisma_migrations` 外全部表，`RESTART IDENTITY CASCADE`。
- `startTestServer()`：`port: 0` 真实 HTTP，返回 `baseUrl` 与 `close()`。

## 4. 验证证据

```text
Test Files  4 passed (4)
Tests       28 passed (28)
Duration    2.41s
```

覆盖：幂等重放、异体 409、失败释放键、5 并发只执行一次、scope/resource 隔离、过期键复用、审计脱敏、事务内审计、金额工具、canonicalize/hash，以及 `/health` 真实 HTTP。

测试库守卫（`DATABASE_URL_TEST` 指向 `factory_dev`）：

```text
[config] refusing to run tests: database name must end with "_test".
exit code 1
```

## 5. 过程问题与处理

1. `tests/global-setup.ts` 中 `net.connect` 在 Vitest globalSetup 环境被系统拒绝 `EACCES 127.0.0.1:55432`；同一连接在测试 worker 内正常。删除 globalSetup，改为 `assertDatabaseReachable()` 的 Prisma 探测，错误信息保持可操作。
2. 失败用例 `keeps keys independent per scope and per resource` 原实现复用同一 scope/key 却改变 `resourceId`，按设计应 409；已改为不同 key 验证资源隔离，并断言 3 条记录。
3. 数据库异常终止后 `postmaster.pid` 残留，重启前需确认无 postgres 进程再清理；`start-db` 首次恢复约 35s 属正常。

## 6. 遗留

- `config.ts` 的测试库守卫使用 `process.exit(1)`，Vitest 会额外打印 `process.exit unexpectedly called`；退出码与拒绝行为正确，后续可改为抛错以美化输出（不影响验收）。
