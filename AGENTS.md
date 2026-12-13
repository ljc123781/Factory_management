# AGENTS.md

本仓库是一个工厂订单协同系统（考核项目）。AI 协作前请先读本文件、`README.md`、`tasks/plan.md`、`docs/` 下的合同与约束。

## 先读什么

1. `tasks/plan.md`：27 天范围、技术与排期（F 全部不选做）。
2. `docs/api-contract.md`、`docs/data-dictionary.md`、`docs/permissions.md`、`docs/operations.md`：当前设计合同与运行约束。
3. `docs/feature-status.md`：实际完成度；**不要把它当计划**。
4. 源码：`backend/src/routes/`、`backend/src/auth/`、`backend/src/orders/`；前端 `frontend/src/pages/`。

## 允许与禁止

- 允许：按当前任务做小步修改、补测试、改文档；保持已有结构和命名。
- 禁止：把 M 要求删减成 F；用假数据兜底接口错误；在日志/响应中输出密码、token、连接串、绝对路径；跳过或放宽测试；用 `migrate reset` 处理运行数据；把真实库用于测试。
- 改 schema 必须新增迁移；改接口必须先改合同。
- 不确定业务规则时，先记录问题并停下来，不自行发明规则。

## 命令（全部在仓库根目录执行）

| 目的 | 命令 |
| --- | --- |
| 安装依赖 | `pnpm install`（本机网络慢时可加 `--registry=https://registry.npmmirror.com`） |
| 启动数据库 | `.\scripts\start-db.cmd` |
| 后端开发 | `pnpm dev:api` |
| 前端开发 | `pnpm dev:web` |
| 类型检查 | `pnpm --filter @factory/backend typecheck` |
| 后端测试 | `pnpm --filter @factory/backend test`（使用 `factory_test`） |
| 迁移 | `pnpm --filter @factory/backend db:migrate` |
| 生成 Prisma Client | `pnpm --filter @factory/backend db:generate` |

## 数据与安全边界

- 业务时区 `Asia/Shanghai`；金额一律整数分。
- 认证主体只来自服务端会话；不接受 body 的 `actorId` / `x-role`。
- 测试库名必须以 `_test` 结尾；测试不得连接 `factory_dev`。
- 迁移、seed、备份恢复、删除数据前必须确认目标环境。

## 完成标准

代码 + 迁移 + 接口合同 + 测试（或可复现步骤）+ `tests/reports/` 记录 + `docs/feature-status.md` 更新，缺一不可。未执行写“未执行”，失败保留原记录并追加复测。
