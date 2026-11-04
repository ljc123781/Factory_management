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

## 5. 恢复与重置（仅限本地合成数据）

- 重启数据库：`stop-db.cmd` → `start-db.cmd`。
- 重新应用迁移：`pnpm --filter @factory/backend db:deploy`（测试库需把 `DATABASE_URL` 指向 `factory_test`）。
- **不要**在开发库上执行 `prisma migrate reset`；演示数据只通过受控 seed 建立（T33 实现，带库名保护）。
- 备份与恢复流程在 T33 补充；备份前先停止写入。

## 6. 日志与排查

- 数据库日志：`D:\data\factory-pg\server.log`（包含连接失败、认证失败、checkpoint）。
- 后端日志：终端输出，含 `requestId`；接口错误响应也带 `requestId`。
- 前端网络错误：浏览器 DevTools → Network，看 `/api/v1/...` 的状态码与响应体。
