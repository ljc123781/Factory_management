# 运行手册（本地开发）

本文件记录启停、日志、常见失败与恢复方式。命令均在仓库根目录执行。

## 1. 组件与端口

| 组件 | 地址 | 启动方式 | 停止方式 |
| --- | --- | --- | --- |
| PostgreSQL 17.6 | `127.0.0.1:55432` | `.\scripts\start-db.cmd` | `.\scripts\stop-db.cmd` |
| 后端 API | `http://127.0.0.1:3000` | `pnpm dev:api` | 终端 Ctrl+C |
| 前端 Vite | `http://127.0.0.1:5173` | `pnpm dev:web` | 终端 Ctrl+C |

数据库数据目录：`D:\data\factory-pg`；日志：`D:\data\factory-pg\server.log`；二进制：`D:\tools\pgsql\bin`。

## 2. 数据库不会自动启动

PostgreSQL 是本机独立进程，**不随终端启动，也不保证开机自启**。以下情况需要手动 `start-db.cmd`：

- 重启电脑后；
- 手动执行过 `stop-db.cmd`；
- 清理进程时误杀了 `postgres.exe`。

判断方法：

```powershell
& 'D:\tools\pgsql\bin\pg_isready.exe' -h 127.0.0.1 -p 55432
# accepting connections → 正常；no response → 未启动
```

## 3. 一次失败的典型样子

`verify.cmd` 输出：

```text
PostgreSQL ready         FAIL   database is not running; run .\scripts\start-db.cmd, then re-run verify
Migration (factory_dev)  FAIL   ...
Migration (factory_test) FAIL   ...
backend tests            FAIL   ...
```

这三项同时失败通常只有**一个原因：数据库没启动**，不是代码坏了。启动数据库后重跑即可。

单独跑测试时，会先得到明确提示：

```text
Error: 无法连接测试数据库（127.0.0.1:55432）：connect ECONNREFUSED …
请先运行 scripts\start-db.cmd。
```

## 4. 其他常见失败

| 现象 | 原因 | 处理 |
| --- | --- | --- |
| `spawn EPERM` / `esbuild` / `schema-engine` 失败 | 在受限沙箱终端运行（DSH、某些 IDE 终端） | 用普通 PowerShell 终端 |
| `role "ljc" does not exist` | psql 未指定 `-U postgres` | 加 `-U postgres` |
| `ECONNREFUSED 127.0.0.1:55432` | 数据库未启动 | `start-db.cmd` |
| 端口 3000 被占用 | 已有后端在跑 | `Get-NetTCPConnection -LocalPort 3000` 查进程，确认后停止 |
| 页面显示“无法连接服务器” | 后端未启动 | `pnpm dev:api`；这是预期错误状态，不是假数据 |
| 启动时报 `postmaster.pid` / “another server might be running” | 上次异常终止留下过期 pid | 先确认 `Get-Process postgres` 为空，再删除 `D:\data\factory-pg\postmaster.pid`，然后 `start-db.cmd` |

## 5. 干净环境与受控初始数据

干净环境使用独立数据库，不覆盖 `factory_dev` / `factory_test`：

```powershell
& 'D:\tools\pgsql\bin\createdb.exe' -h 127.0.0.1 -p 55432 -U postgres factory_clean_demo
$env:DATABASE_URL='postgresql://postgres@127.0.0.1:55432/factory_clean_demo?schema=public'
# 干净 clone 必须先生成 Prisma Client；跳过会在 seed/typecheck 报缺少导出
pnpm --filter @factory/backend db:generate
pnpm --filter @factory/backend db:deploy
$env:SEED_CONFIRM_DATABASE='factory_clean_demo'
pnpm --filter @factory/backend db:seed
```

seed 的库名保护：`NODE_ENV=production` 需 `SEED_ALLOW_PRODUCTION=1`；非 `_dev` 库需 `SEED_CONFIRM_DATABASE=<库名>`；测试库仍需 `SEED_ALLOW_TEST=1`。**不要**在开发库执行 `prisma migrate reset`；演示数据只通过受控 seed 建立。

## 6. 备份与恢复（仅限本地合成数据）

备份前先停止后端写入，保证数据库行与附件文件对应同一时点。

```powershell
# 备份数据库 + backend/uploads，生成 manifest.json（SHA-256、版本、git commit）
.\scripts\backup.cmd -Database factory_clean_demo
# 输出目录形如 D:\data\factory-backups\factory_clean_demo-20261114-001226
```

恢复必须换一个隔离库名，不能覆盖源库或 `factory_dev` / `factory_test` / 系统库：

```powershell
.\scripts\restore.cmd `
  -BackupDir 'D:\data\factory-backups\factory_clean_demo-20261114-001226' `
  -TargetDatabase factory_restore_demo
# 目标库或上传目录已存在时，追加 -Force 才会替换
```

恢复会创建新库、`pg_restore`、复制附件到隔离上传目录，并写 `tests/reports/evidence/T33-restore-result.json`。启动指向恢复库的 API 后，才能读取订单/附件并核对下载字节；备份源库保持不变。

### 6.1 应用回退与迁移风险

- **Git 回退不会回滚数据库**：把代码切回旧提交只改变应用文件，数据库 schema 与数据仍在原处；如果旧代码不兼容新 schema，应用会启动或查询失败。
- **迁移没有自动 down**：本项目迁移只提供向前 SQL，不提供 `migrate down`。不要用删除迁移文件或手改 `_prisma_migrations` 的方式“回退”。
- **安全回退顺序**：先停写并备份当前库与 uploads → 切回目标代码 → 在隔离库恢复对应快照并验证 → 再把应用指向恢复库；不要直接在唯一生产库上试旧代码。
- **schema 不兼容时**：优先前向修复（新增兼容迁移）；无法前向修复时，只能恢复备份快照，并明确告知该时点之后的业务数据会丢失。
- **回退演练边界**：M 版已演练数据库+附件恢复到隔离库（A33/A34），未演练应用二进制/部署版本回退（F 未选做）；因此本手册只声明数据恢复能力，不声明零停机回退能力。

## 7. 安全与限额

- 登录失败按 `IP + 邮箱` 内存计数，15 分钟窗口内 5 次失败后封禁 15 分钟；返回 `429 LOGIN_RATE_LIMITED` 与 `Retry-After`。进程重启会清空计数；多实例部署时应改用共享存储（M 版单实例）。
- 全局响应头：`nosniff`、`frame-options DENY`、`referrer-policy no-referrer`、`permissions-policy`、`CSP default-src 'none'`；生产环境追加 HSTS。若未来引入外部静态资源，需要同步调整 CSP。
- CORS：默认不启用；独立前端源通过 `CORS_ORIGINS` 精确列出，禁止 `*` 与凭据组合。
- 金额/数量：数量 ≤ `1,000,000`，单价 ≤ 32 位整数；所有乘法与汇总经过 `money.ts`，溢出返回 `400 AMOUNT_OVERFLOW`。修改上限必须同时评估 `Int` 列范围与前端输入控件。
- 会话：HttpOnly Cookie，服务端仅存 token 哈希；登录时清理过期会话。退出只撤销当前会话。

## 8. 日志与排查

- 数据库日志：`D:\data\factory-pg\server.log`（包含连接失败、认证失败、checkpoint）。
- 后端日志：终端输出，含 `requestId`；接口错误响应也带 `requestId`。
- 前端网络错误：浏览器 DevTools → Network，看 `/api/v1/...` 的状态码与响应体。
