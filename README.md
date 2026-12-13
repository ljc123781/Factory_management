# 工厂业务协同管理系统

一笔客户订单从采购、到货、生产、质检、包装走到发货的前后端系统。管理员使用 Web 后台，物流、生产、品控、包装使用平板端；所有业务数据保存在服务端 PostgreSQL 中。

> 当前状态：T01–T36 已完成（工作区、数据库、后端/前端骨架、公共机制、身份模型、登录会话、授权守卫、登录页与角色入口、主数据 API 与管理页面、订单模型与展示号、订单 API、订单页面与 A04、采购单 API/页面与 A06、到货 API/幂等/累计守卫、到货页面与 A07 未知结果恢复、生产下发/报工与 A10、质检录入/放行与 A12、包装下发/登记与 A14、发货触发/登记与 A15、订单事件/集中状态守卫/九阶段时间线与 A23、四个现场队列核验、手工库存与 A18–A20、并发/幂等/A32 可靠性套件、订单利润与 A22、订单附件与 A24、订单列表 xlsx 导出与 A26、关键事件通知与 A27、看板统计与 A28、异常上报与 A29、审计接入与 A30、干净库/备份恢复与 A33/A34、T34 干净安装与浏览器闭环）。T34 从 `git clone` 开始，用 `pnpm install --frozen-lockfile`、`db:generate`、`db:deploy`、受控 seed 建立独立库；五角色全流程订单、API 重启后读回、第二个浏览器会话可见均已验证，关闭后端时前端显示“无法确认登录状态”而不是样例/空列表。T35 完成文档定稿：新增 PRD、R01–R27 需求追溯表、5 个真实 AI 协作案例与文档索引，README/操作手册按 T34 干净安装实测命令更新；A35 文档审计通过。T36 在隔离库完成最终彩排：真实五角色 100 件订单全流程、13 事件/九阶段、利润 ¥878.00/70.24%、附件 91 字节逐字节下载、13 条通知、看板与 xlsx 导出一致，16/16 检查通过；新增演示脚本与提交说明。M 验收补强又完成 R24 包装/发货草稿与换人隔离、A19 跨主体幂等、A20 补测、回退说明和 1440/1024/390 响应式证据。功能状态以 `docs/feature-status.md` 为准，本文不预填“已实现”。

## 环境（已实测）

| 项目 | 版本/条件 | 核验方式 |
| --- | --- | --- |
| 操作系统 | Windows（本机） | — |
| Node.js | 要求 ≥22；本机实测 v24.21.0 | `node -v` |
| pnpm | 12.4.2（根 `packageManager` 已锁定） | `pnpm -v` |
| PostgreSQL | 17.6 便携版，`D:\tools\pgsql`，端口 55432 | `pg_isready -p 55432` |
| 数据库 | `factory_dev`（开发）、`factory_test`（测试，仅测试使用） | `psql -l` |

不使用 Docker；PostgreSQL 以本机便携版运行，监听 `127.0.0.1:55432`，仅本机可访问。

## 目录

```text
backend/    Fastify + Prisma API（端口 3000）
frontend/   React + Vite 管理端与平板端（端口 5173）
docs/       接口合同、数据字典、状态与权限、功能状态、运行手册
tasks/      plan.md / todo.md
tests/      测试报告（reports）与证据（evidence）
scripts/    数据库安装/启停、备份恢复
```

## 文档

| 文档 | 用途 |
| --- | --- |
| [PRD-factory.md](PRD-factory.md) | 产品目标、角色、端到端流程、业务规则、M/F 边界与限制 |
| [docs/需求追溯表.csv](docs/需求追溯表.csv) | R01–R27 → 接口/表/实现/测试/证据/状态 |
| [docs/feature-status.md](docs/feature-status.md) | 当前实际完成度与证据；部分实现/不适用如实标注 |
| [docs/api-contract.md](docs/api-contract.md) | 接口、权限、错误码、幂等与响应头 |
| [docs/data-dictionary.md](docs/data-dictionary.md) | 数据表、约束、索引、派生口径与迁移 |
| [docs/permissions.md](docs/permissions.md) | 五角色资源/字段/文件权限矩阵 |
| [docs/operations.md](docs/operations.md) | 启停、日志、迁移、受控 seed、备份恢复、排错 |
| [docs/ai-log.md](docs/ai-log.md) | 真实 AI 协作案例：问题、建议、失败、复测 |
| [docs/demo-script.md](docs/demo-script.md) | 12–15 分钟演示脚本、预期数字与失败回退 |
| [SUBMISSION.md](SUBMISSION.md) | 提交说明、范围、验证结果、已知限制与依赖许可 |
| [docs/README.md](docs/README.md) | 文档索引与阅读顺序 |
| [tests/reports/](tests/reports/) | 任务/验收报告与 `evidence/` 证据 |

## 首次启动

在项目根目录打开 PowerShell：

```powershell
# 1. 安装 PostgreSQL 便携版并创建 dev/test 库（已执行过则跳过）
#    脚本默认读取 D:\tools\postgresql-17.6.zip；如尚未下载，请先从
#    https://www.enterprisedb.com/download-postgresql-binaries 下载 Windows x64 binaries，
#    或执行 .\scripts\install-db.cmd -ZipPath <你的 zip 路径>
.\scripts\install-db.cmd

# 2. 配置环境变量
Copy-Item .env.example .env
# 修改 .env 中的 SESSION_SECRET（不要提交 .env）

# 3. 安装依赖（需要网络）
pnpm install --frozen-lockfile

# 4. 启动数据库（若未运行）
.\scripts\start-db.cmd

# 5. 生成 Prisma Client（干净安装后必须执行一次）
pnpm --filter @factory/backend db:generate

# 6. 应用迁移（全新数据库从这里建表）
pnpm --filter @factory/backend db:deploy

# 7. 写入合成身份数据（可重复执行；首次写入默认密码）
pnpm --filter @factory/backend db:seed
```

> 干净安装时 `pnpm install` 不会自动生成 Prisma Client；跳过第 5 步会在 seed/typecheck 时报 `@prisma/client` 缺少导出。
> 种子脚本只会创建合成数据。`--reset-passwords` 可重置已有账号密码；`SEED_PASSWORD` 可覆盖默认密码。

> `.ps1` 脚本若被执行策略拦截，请使用同目录的 `.cmd` 包装器，或运行
> `powershell -NoProfile -ExecutionPolicy Bypass -File scripts\start-db.ps1`。

### 启动前后端（两个终端）

```powershell
# 终端 A：后端（http://127.0.0.1:3000）
pnpm dev:api

# 终端 B：前端（http://127.0.0.1:5173）
pnpm dev:web
```

浏览器打开 `http://127.0.0.1:5173`，管理端在 `/admin`，现场端在 `/tablet`。
Vite 已把 `/api` 代理到后端，开发期不需要额外 CORS 配置。

## 演示账号（合成数据）

`db:seed` 会创建以下账号，默认密码均为 `Factory123!`（仅用于本机演示）：

| 角色 | 邮箱 | 部门 |
| --- | --- | --- |
| 管理员 | `admin@factory.local` | — |
| 物流 | `logistics@factory.local` | 物流部 |
| 生产 A | `pro-a@factory.local` | 生产一部 |
| 生产 B | `pro-b@factory.local` | 生产二部 |
| 品控 | `qc@factory.local` | 品控部 |
| 包装 | `pack@factory.local` | 包装部 |

登录页已可用：匿名访问受保护路径会跳转 `/login`，登录后按角色进入管理端或现场端；退出会撤销服务端会话并清空前端查询缓存。登录接口为 `POST /api/v1/auth/login`、`POST /api/v1/auth/logout`、`GET /api/v1/auth/me`；角色/部门授权与字段裁剪规则见 `docs/permissions.md`。

### 安全与限额

- 登录失败按 `IP + 邮箱` 计数：15 分钟内 5 次失败后返回 `429 LOGIN_RATE_LIMITED` 并带 `Retry-After`，不是永久锁号；成功登录清除计数。
- 所有响应附带 `X-Content-Type-Options: nosniff`、`X-Frame-Options: DENY`、`Referrer-Policy: no-referrer`、`Permissions-Policy` 与 `Content-Security-Policy: default-src 'none'`；生产环境额外发送 HSTS。
- 跨域默认关闭；仅在需要独立前端源时设置 `CORS_ORIGINS`（逗号分隔），不要使用 `*`。
- 金额与数量在 API、Zod 与金额工具三层限幅：单行数量上限 `1,000,000`，单价上限 32 位整数；乘法/汇总超出安全范围返回 `400 AMOUNT_OVERFLOW`，不会写入数据库。
- 登录页仅在 `VITE_DEMO_MODE=true` 的演示构建中展示合成账号邮箱；默认构建不展示账号列表、不预填密码。

## 验证

一条命令跑完当前所有可自动检查项（环境、数据库、迁移、密钥、类型、测试、构建；服务运行时再查 health/ready/代理）：

```powershell
.\scripts\verify.cmd
```

预期：`SUMMARY PASS=n FAIL=0`；后端未启动时 HTTP 三项显示 `SKIP`，启动后显示 `PASS`。
跳过耗时项可用 `.\scripts\verify.cmd -SkipTests -SkipBuild`。

**如果 `PostgreSQL ready` 显示 FAIL**：数据库没有运行。先执行 `.\scripts\start-db.cmd` 再重跑。核查脚本不会自动启动数据库（自动拉起会掩盖真实状态），此时迁移与测试会显示 `SKIP` 而不是连带报错。更多排错见 [docs/operations.md](docs/operations.md)。

| 检查 | 命令 | 说明 |
| --- | --- | --- |
| 依赖安装 | `pnpm install --frozen-lockfile` | 使用根锁文件 |
| 数据库就绪 | `.\scripts\start-db.cmd` | 输出 `accepting connections` |
| 后端服务 | `pnpm dev:api` | http://127.0.0.1:3000 |
| 前端页面 | `pnpm dev:web` | http://127.0.0.1:5173 |
| 后端测试 | `pnpm --filter @factory/backend test` | 只连 `factory_test` |
| 前端构建 | `pnpm --filter @factory/frontend build` | 生成 `frontend/dist` |

> 若受限终端拦截 Prisma、Vite、Vitest 的子进程（EPERM），请在普通 PowerShell 终端执行上述命令；这是终端沙箱限制，不是项目依赖缺失。

## 业务时区与金额

- 业务时区统一为 `Asia/Shanghai`（UTC+08:00）。
- 金额以人民币整数分存储与计算，展示时换算为元。

## 已知限制

- 主数据 API 与管理页面已完成（管理员 `/admin/master-data`）；订单、采购、生产、质检、包装与发货页面已完成（`/admin/orders`，详情内“新建采购单/下发生产/下发质检/下发包装/触发发货”与订单时间线；现场 `/tablet/logistics`、`/tablet/logistics/shipping`、`/tablet/production`、`/tablet/qc`、`/tablet/packing`）。到货登记提供超时后的结果未知、查询与同键重试；生产报工、包装与发货使用幂等键，超时后提示重试但未提供独立查询入口；T22 起订单事件只追加、时间线只读，电镀恒为“不适用”，不提供通用状态修改/撤销。库存只由管理员在 `/admin/inventory` 手工增减，到货、生产、包装、发货不自动扣减（M 版口径）；不做预占、预警或旧库存导入。T25 增加真实 HTTP + PostgreSQL 的并发/幂等/A32 回滚套件。T26 在订单详情增加利润卡片（销售额/采购成本/生产成本/毛利/毛利率），按快照整数分聚合，采购按实际采购量、生产按有效报工计入，负毛利不归零，并明确“不等同于最终财务利润”。T27 在订单详情增加附件存档：仅 ADMIN 上传/下载，单文件不超过 5 MiB，允许 PDF/PNG/JPG/JPEG/XLSX，服务端校验扩展名、MIME 与文件头；文件以 UUID 键存放，原始文件名只作元数据，软删除保留审计与物理文件，不解析文件内容。T28 在订单列表提供“导出 xlsx”（`GET /api/v1/exports/orders`）：仅 ADMIN，复用当前搜索/状态、导出全部匹配行而非当前页；金额为元数值单元格，空结果只保留表头，现场角色直接访问导出 URL 返回 403。T29 在订单事件同事务生成管理员通知，通知按接收人隔离，未读计数与列表一致，标记已读幂等；通知是事件快照，不替代审计日志。T30 将看板替换为真实统计：订单八态计数（含 0）与列表合计一致、生产任务下发/报工进度、订单毛利汇总与逐单明细；所有数字由业务表实时聚合，M 版固定全部订单、不提供负责人/日期筛选，无工时数据因此不展示每小时产能。T31 增加现场异常上报：四类现场角色可关联订单/本部门生产任务提交 5–1000 字描述，管理员在 `/admin/exceptions` 查看全部，现场只能看自己的记录；上报只写报告与审计，绝不改数量、状态或完成量，M 版无处理状态/处理人。T32 统一审计：成功写操作与业务同事务写 `AuditLog`，失败写操作由全局错误钩子追加 `FAILURE`（只记 method/path/status/errorCode，不记请求体），`requestId` 与 `x-request-id` 关联，秘密字段写入前脱敏；没有审计修改/删除接口。T33 补齐环境交付：`scripts/backup.ps1` 生成 PostgreSQL custom dump、附件副本与 SHA-256 manifest，`scripts/restore.ps1` 只允许恢复到不同于源库的隔离库并隔离上传目录；A33/A34 演练在全新 `factory_clean_t33` 上迁移+seed、建单上传附件、重启读回、备份后恢复到 `factory_restore_t33` 并逐字节下载核对。T34 在干净 clone 上完成安装、迁移、受控 seed 与浏览器闭环：全流程订单、API 重启后读回、第二浏览器可见；后端关闭时明确提示“无法确认登录状态”，不回退样例数据。T35 已完成 PRD、需求追溯表、AI 记录与文档定稿。T36 完成隔离库最终彩排与提交材料：演示脚本 `docs/demo-script.md`、提交说明 `SUBMISSION.md`、报告 `tests/reports/T36-rehearsal.md`；彩排 16/16 通过。M 验收补强后，R24 的到货、生产、包装、发货均保留可恢复草稿：包装/发货草稿含幂等键、数量与备注，刷新可恢复；登录/退出清除本机 `factory:*` 草稿，换操作人不继承。系统仍不提供自动同步队列（F 未选做），操作员需在恢复连接后主动查询或同键重试。响应式证据覆盖 1440×900、1024×768、390×844 的看板与订单详情（`T36-responsive-*.png`），无横向页面溢出。F 全部未选做。
- 本机数据库使用 trust 认证，仅因只监听 127.0.0.1；不得暴露到局域网或公网。
