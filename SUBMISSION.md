# 提交说明（M 验收最终版）

项目：工厂业务协同管理系统
作者：ljc
完成日期：2026-12-13
基线提交：`5fe5bbd`（T36 + M 验收补强）
最终提交：tag `m-final`（指向本文件所在提交；远程同步后可用 `git rev-parse m-final` 复核）
远程仓库：https://github.com/ljc123781/Factory_management.git

## 1. 交付范围

- 五角色：管理员、物流、生产、品控、包装。
- 一笔订单从建单、采购、到货、生产、质检/放行、包装到发货完成的主链路。
- 主数据、订单、采购、到货、生产、质检、包装、发货、库存、利润、附件、导出、通知、看板、异常上报、审计。
- 27 条 M 需求中：25 条已实现；R06 不适用（M 版不启用电镀）；R18 不提供（M 允许不导入）。R24 已补齐包装/发货可恢复草稿与换人隔离。
- 全部 F 未选做。

功能状态以 [docs/feature-status.md](docs/feature-status.md) v3.9 为准；逐条追溯见 [docs/需求追溯表.csv](docs/需求追溯表.csv)。

## 2. 快速开始

环境：Windows、Node.js ≥ 22（本机实测 v24.21.0）、pnpm 12.4.2、PostgreSQL 17.6（本机便携版，端口 55432）。

```powershell
# 1. 安装 PostgreSQL 并创建 dev/test 库（已安装可跳过）
#    脚本默认读取 D:\tools\postgresql-17.6.zip。首次使用请从
#    https://www.enterprisedb.com/download-postgresql-binaries 下载 Windows x64 binaries，
#    或 .\scripts\install-db.cmd -ZipPath <zip 路径>
.\scripts\install-db.cmd

# 2. 配置环境
Copy-Item .env.example .env
# 修改 SESSION_SECRET；不要提交 .env

# 3. 安装依赖
pnpm install --frozen-lockfile

# 4. 启动数据库
.\scripts\start-db.cmd

# 5. 生成客户端并应用迁移
pnpm --filter @factory/backend db:generate
pnpm --filter @factory/backend db:deploy

# 6. 合成演示数据
pnpm --filter @factory/backend db:seed
```

两个终端启动：

```powershell
pnpm dev:api
pnpm dev:web
```

浏览器打开 `http://127.0.0.1:5173`。默认账号密码均为 `Factory123!`：

| 角色 | 账号 |
| --- | --- |
| 管理员 | `admin@factory.local` |
| 物流 | `logistics@factory.local` |
| 生产一部 | `pro-a@factory.local` |
| 生产二部 | `pro-b@factory.local` |
| 品控 | `qc@factory.local` |
| 包装 | `pack@factory.local` |

完整演示顺序、预期数字与失败回退见 [docs/demo-script.md](docs/demo-script.md)。

## 3. 验证结果

最终版本执行：

```powershell
.\scripts\verify.cmd
```

结果：`PASS=11 FAIL=0 SKIP=1`。跳过项仅为未启动的 Vite dev proxy；后端测试、类型检查、前端构建、health/ready 在服务运行时均通过。

| 项目 | 结果 |
| --- | --- |
| 后端测试 | 30 文件 241 项通过（含隔离 DB 集成/并发/回滚/安全） |
| 前端构建 | 通过 |
| 迁移 | 25 条，dev/test/干净库均验证 |
| 干净安装 | `pnpm install --frozen-lockfile` + `db:generate` + `db:deploy` + seed 通过 |
| 浏览器闭环 | T34 8/8；T36 彩排 16/16；A31 草稿/换人隔离 10/10 |
| 响应式 | 1440×900、1024×768、390×844 看板与订单详情 6/6 无横向溢出 |
| 备份恢复 | A33/A34 15/15，恢复到隔离库并逐字节核对附件 |
| 文档审计 | A35 6/6 |
| 安全/并发 | A19/A20/A30/A32 覆盖（跨主体幂等、并发、审计、故障回滚）；登录限流 5 次/15 分钟、CSP/安全响应头、金额上限 `AMOUNT_OVERFLOW` |

T36 彩排使用隔离库 `factory_t36_demo`，订单 `ORD-20261115-0001`：销售 ¥1,250.00、采购 ¥252.00、生产 ¥120.00、毛利 ¥878.00、毛利率 70.24%；时间线 9 阶段/13 事件，电镀“不适用”；附件、通知、看板、导出均通过。记录见 [tests/reports/T36-rehearsal.md](tests/reports/T36-rehearsal.md)。

## 4. 文档与证据

| 文档 | 内容 |
| --- | --- |
| [PRD-factory.md](PRD-factory.md) | 产品目标、角色、流程、规则、M/F 范围、限制 |
| [docs/需求追溯表.csv](docs/需求追溯表.csv) | R01–R27 → 接口/表/实现/测试/证据 |
| [docs/feature-status.md](docs/feature-status.md) | 逐条实际状态；R24 已补齐草稿，F 未选做 |
| [docs/api-contract.md](docs/api-contract.md) | 接口、权限、错误码、幂等/附件/导出等 |
| [docs/data-dictionary.md](docs/data-dictionary.md) | 表、约束、索引、派生口径与迁移 |
| [docs/permissions.md](docs/permissions.md) | 五角色资源/字段/文件权限 |
| [docs/operations.md](docs/operations.md) | 启停、迁移、受控 seed、备份恢复、排错 |
| [docs/demo-script.md](docs/demo-script.md) | 12–15 分钟演示脚本与回退 |
| [docs/ai-log.md](docs/ai-log.md) | 5 个真实 AI 协作案例（含失败与复测） |
| [tests/reports/](tests/reports/) | 各任务报告与 `evidence/` 证据 |

提交源码包（由 `git archive` 生成，不含 `.env`、`node_modules`、数据库、上传文件）：

```text
D:\dsh-workspace\ds_project\Factory_management\factory-system-M-final.zip
```

## 5. 已知限制

- **R24 草稿为浏览器本地**：到货/生产/包装/发货会保留幂等键、数量与备注，刷新可恢复；登录/退出清除 `factory:*`，换操作人不继承。草稿不跨设备同步，也没有自动待同步队列（F 未选做），恢复连接后仍需操作员主动查询或同键重试。
- 全部 F 未选做：多明细/多采购/多生产任务、电镀、返工报废、撤销、导入、多部门流转、导出历史、交期提醒、审计检索等。
- M 版库存只由管理员手工增减；到货、生产、包装、发货不自动扣库存；不做预占/预警。
- 利润是按订单、采购、生产反馈快照计算的毛利，不是财务利润。
- 没有工时数据，不显示每小时产能。
- 审计只读；不提供管理端审计检索、修改、删除接口。
- 本机数据库 trust 认证且仅监听 `127.0.0.1`，不得暴露到局域网或公网。
- 备份是停写快照，不是热备/PITR；只包含数据库与附件，不含应用二进制。

## 6. 依赖与许可

| 组件 | 用途 | 许可 |
| --- | --- | --- |
| Fastify 5 | HTTP 服务 | MIT |
| Prisma 6 / @prisma/client | ORM 与迁移 | Apache-2.0 |
| PostgreSQL 17 | 数据库 | PostgreSQL License |
| React 19 / React Router 7 / TanStack Query 5 | 前端 | MIT |
| Ant Design 6 | 管理端组件 | MIT |
| ExcelJS 4 | xlsx 导出 | MIT |
| Zod 4 | 输入校验 | MIT |
| Vite 8 / Vitest 5 | 构建与测试 | MIT |

完整依赖版本以 `pnpm-lock.yaml` 为准。第三方许可证文本分别随对应 npm 包分发；本项目不复制、不再分发其源码。

## 7. AI 使用与本人工作

- 使用 AI 辅助需求拆解、代码草稿、测试设计、排错与文档整理；AI 建议均经本人判断和实际命令/测试复测，不直接把未验证输出当结果。
- 5 个真实案例（含一次 AI 判断错误、失败现象与修复复测）见 [docs/ai-log.md](docs/ai-log.md)。
- 需求理解、范围取舍、数据模型/权限/事务方案、最终验收与提交由本人负责；没有提交他人的完整工厂工程。

## 8. 提交前检查

- [x] 源码、锁文件、`.env.example`、迁移、受控 seed
- [x] 干净安装与启动路径实测（T34）
- [x] M 场景逐条状态与证据（feature-status / 追溯表）
- [x] F 明确标未选做
- [x] 备份恢复到隔离环境记录（T33）
- [x] 演示脚本与彩排（T36）
- [x] 已知限制、依赖许可、AI 使用说明
- [x] 推送远程（T35 `da34d9a`、T36 `45a7067`、M 验收补强已同步 `origin/master`，tag `m-final`）
- [x] 生成最终源码包 `factory-system-M-final.zip`（由最终 HEAD 的 `git archive` 生成）
