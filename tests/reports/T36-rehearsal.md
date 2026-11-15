# T36 最终彩排与提交检查

日期：2026-11-15（Asia/Shanghai）
基线：`da34d9a`（T35 文档定稿）+ 本文档所在 T36 提交
环境：Windows、Node v24.21.0、pnpm 12.4.2、PostgreSQL 17.6 便携版
隔离库：`factory_t36_demo`（25 条迁移 + 受控 seed；源 `factory_dev` 未改动）
运行端口：API `3104`、前端 preview `4176`
演示订单：`ORD-20261115-0001`（UUID `d1982267-9603-4c04-ac53-6fd7eeaf20aa`）

## 1. 彩排目标

按最终提交版本重新执行一次端到端流程，确认：

1. 五种角色能使用真实会话登录；
2. 一笔 100 件订单能走完采购、到货、生产、质检、包装、发货；
3. 数量、金额、订单状态与时间线一致；
4. 利润、附件、通知、看板、导出仍可用；
5. 演示脚本中的页面路径、按钮、预期数字与当前版本一致；
6. 提交材料完整，已知限制如实说明。

## 2. 执行方式

```powershell
# 隔离库（仅演示，不覆盖 dev/test）
createdb -h 127.0.0.1 -p 55432 -U postgres factory_t36_demo
$env:DATABASE_URL='postgresql://postgres@127.0.0.1:55432/factory_t36_demo?schema=public'
pnpm --filter @factory/backend db:deploy
$env:SEED_CONFIRM_DATABASE='factory_t36_demo'
pnpm --filter @factory/backend db:seed

# 隔离 API 与 preview（4176 代理到 3104）
$env:PORT='3104'; pnpm --filter @factory/backend exec tsx src/server.ts
$env:VITE_API_PROXY='http://127.0.0.1:3104'; pnpm -C frontend preview -- --port 4176

# 自动彩排
node tests/reports/evidence/t36-rehearsal.mjs
```

`t36-rehearsal.mjs` 通过真实 HTTP 以五角色完成建单与后续业务动作，再用无头 Edge 读取管理员看板、订单详情与通知页；不启动替身服务、不写 mock 数据。

## 3. 结果

`T36-rehearsal.json`：**PASS**，16/16。

最终 `.\scripts\verify.cmd`：**PASS=11 FAIL=0 SKIP=1**；30 文件 237 项后端测试、typecheck、frontend build、health/ready 均通过；仅未启动的 Vite dev proxy 跳过。

| 检查 | 结果 | 证据 |
| --- | --- | --- |
| 五角色真实登录 | PASS | 五个独立 Session Cookie |
| 建单并返回 requestId | PASS | `ORD-20261115-0001` / `74e778a3…` |
| 全流程完成 | PASS | 状态 `COMPLETED` |
| 订单金额 | PASS | `125000` 分 = ¥1,250.00 |
| 13 条订单事件 | PASS | ORDER_CREATED → ORDER_COMPLETED |
| 九阶段投影 | PASS | 8 个 DONE + 电镀 `NOT_APPLICABLE` |
| 电镀无伪事件 | PASS | `nineStages` 中无电镀事件 |
| 利润 A22 口径 | PASS | 销售 125000 − 采购 25200 − 生产 12000 = 87800 分；70.24% |
| 附件上传/下载 | PASS | 91 字节 PDF，逐字节一致 |
| 该订单通知 | PASS | 13 条，未读 13 |
| 看板已完成计数 | PASS | 总订单 1，已完成 1 |
| 导出包含订单 | PASS | 订单号与金额 ¥1,250 一致 |
| 看板页面渲染 | PASS | 状态分布、生产进度、利润汇总 |
| 订单详情渲染 | PASS | 事件记录、70.24%、附件文件名 |
| 时间线九阶段渲染 | PASS | `.order-timeline-stages` 9 项 |
| 通知页渲染 | PASS | 到货通知等 13 条 |

截图：

- `tests/reports/evidence/T36-demo-dashboard.png`
- `tests/reports/evidence/T36-demo-order.png`
- `tests/reports/evidence/T36-demo-notifications.png`

## 4. 演示脚本核对

`docs/demo-script.md` 的路径与当前版本一致：

- `/admin`、`/admin/orders`、`/admin/orders/:id`、`/admin/notifications`
- `/tablet/logistics`、`/tablet/logistics/shipping`、`/tablet/production`、`/tablet/qc`、`/tablet/packing`
- 建单 → 采购 → 到货 → 生产 → 质检/PASS → 包装 → 发货 → 时间线/利润/附件 → 通知/看板/导出
- 预期数字：¥1,250.00、¥252.00、¥120.00、¥878.00、70.24%

彩排本身用 API 执行写操作、浏览器读取管理员视图；各角色写侧 UI 已由 T14–T32 的 A 场景证据覆盖，T36 不重复伪造新的 UI 写路径。

## 5. 提交材料检查

| 交付项 | 位置/状态 |
| --- | --- |
| 源码与锁文件 | Git 仓库；`pnpm-lock.yaml` |
| 环境样例 | `.env.example`；不含真实密钥 |
| 迁移 | 25 条；`pnpm --filter @factory/backend db:deploy` |
| 受控 seed | `backend/prisma/seed.ts`；库名/生产保护 |
| 启动与验证 | `README.md`、`docs/operations.md`、`scripts/verify.cmd` |
| 功能状态 | `docs/feature-status.md` v3.7；R24 部分实现，F 未选做 |
| 追溯 | `docs/需求追溯表.csv`（27×10） |
| 演示 | `docs/demo-script.md` |
| 测试记录 | `tests/reports/*.md` 与 `tests/reports/evidence/*` |
| 备份恢复 | `tests/reports/T33-clean-backup-restore.md`、`T34-clean.md` |
| 已知限制 | 本文第 6 节、README、PRD 第 9 节 |

## 6. 已知限制与不演示项

- R24 仍为部分实现：只有到货具备完整“未知结果—查询—同键重试”闭环；其他写接口有幂等键与错误提示，但没有持久草稿/待同步队列。
- 全部 F 未选做：多明细/多采购/多任务、电镀、返工报废、撤销、导入、多部门流转、导出历史、交期提醒、审计检索等。
- M 版库存只由管理员手工调整；到货、生产、包装、发货不自动改库存。
- 利润是按快照计算的订单毛利，不是财务利润。
- 本机数据库使用 trust 认证，仅监听 127.0.0.1，不可暴露到局域网/公网。
- T35 提交在生成时曾因 GitHub 网络不可达未推送；最终提交前需确认 `git status` 与远端同步。

## 7. 结论

T36 彩排通过。系统可按 `docs/demo-script.md` 完成一笔订单的端到端演示，且金额、状态、时间线、利润、附件、通知、看板、导出均有当前版本证据。提交时按 `SUBMISSION.md` 如实说明“M 完成情况、R24 部分实现、F 未选做、已知限制”。
