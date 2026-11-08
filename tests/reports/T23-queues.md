# T23 四个现场队列核验

日期：2026-11-08 ｜ 结论：**已完成（复用 T17–T21 实现，T23 完成跨队列核验与文档）**

## 队列与权限

| 现场角色 | 页面 | 服务端来源 | 进入条件 | 离开条件 |
| --- | --- | --- | --- | --- |
| 物流 | `/tablet/logistics` | `GET /api/v1/arrivals/pending` | 采购单 `ORDERED`/`PARTIALLY_ARRIVED` 且该明细剩余 > 0 | 累计到货达到采购量 |
| 物流 | `/tablet/logistics/shipping` | `GET /api/v1/tablet/logistics/queue` | 订单 `SHIPPING` 且可发剩余 > 0 | 发货足量后订单 `COMPLETED` |
| 生产 | `/tablet/production` | `GET /api/v1/tablet/production/my-tasks` | 本部门任务 `PENDING`/`IN_PROGRESS` | 报工累计达到任务量 |
| 品控 | `/tablet/qc` | `GET /api/v1/inspections/pending` | 订单 `PENDING_QC` 且尚未录入检验结果 | 提交检验结果（等待管理员放行） |
| 包装 | `/tablet/packing` | `GET /api/v1/tablet/packing/queue` | 订单 `PACKING` 且可包剩余 > 0 | 累计包装达到放行量 |

所有队列均由服务端返回结构化状态与数量；页面按钮只依据这些字段和剩余量渲染，不解析中文标签，也不在前端自行推断订单状态。管理员订单详情的动作按钮仍由 `operation-summary.allowedActions` 驱动。

## 核验

自动化测试已覆盖每个队列的权限、进入、累计与离开：

- 到货：`backend/tests/integration/arrivals.test.ts` — 匿名/品控 403，物流与管理员可见；部分到货剩余正确；足量后队列为空。
- 发货：`backend/tests/integration/shipments.test.ts` — 仅物流可读；未触发/零可发不可见；发货足量后移除。
- 生产：`backend/tests/integration/production.test.ts` — 仅本部门任务；跨部门不可见；完工后从“我的任务”移到最近完工。
- 质检：`backend/tests/integration/inspections.test.ts` — 仅品控/管理员可读；录入后从待检队列移除。
- 包装：`backend/tests/integration/packings.test.ts` — 仅包装可读；未下发不可见；足量后队列为空。

界面证据：

- 物流到货 `tests/reports/evidence/T17-arrival-pending.png`
- 物流发货 `tests/reports/evidence/T21-shipping-queue.png`
- 生产任务 `tests/reports/evidence/T18-production-task.png`
- 生产历史 `tests/reports/evidence/T18-production-history.png`
- 品控待检/录入 `tests/reports/evidence/T19-qc-recorded.png`
- 包装队列 `tests/reports/evidence/T20-packing-queue.png`

## 结论

四个现场角色均有独立入口、服务端权限过滤与空态；队列在动作完成后自动移除，不依赖前端硬编码。T23 无新增业务代码，完成的是跨队列一致性核验；新增能力从 T24 库存开始。
