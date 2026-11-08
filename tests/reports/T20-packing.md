# T20 包装闸门：实现与验证

- 日期：2026-11-08
- 范围：R10 M（管理员下发包装、包装现场登记、累计不得超过放行量、幂等重试）
- 验收场景：A14
- 交付提交：见同批次提交 `feat(packing): dispatch and packing records with A14 evidence`

## 模型与迁移

### PackingRecord

| 字段 | 说明 |
| --- | --- |
| `id` | UUID 主键 |
| `orderId` | 订单外键，`Restrict` |
| `orderItemId` | 订单明细外键，`Restrict` |
| `quantity` | 本次包装数量，`CHECK > 0` |
| `remark` | 可选备注，最多 500 字 |
| `packedById` | 包装操作者 |
| `packedAt` / `createdAt` | 包装时间与记录时间 |

索引：`(orderId, packedAt)`、`(packedById)`。

设计决定：**不建包装下发表**。管理员下发动作直接把订单从 `QC_DONE` 改为 `PACKING`，`PACKING` 状态本身就是“已下发”闸门；这避免“下发表 + 状态”双写不一致。代价是当前不支持对同一订单分批多次下发；M 版一次放行、一次包装足够。

迁移：

- `20261108051646_t20_packing`：建表、外键与索引
- `20261108051800_t20_packing_checks`：`PackingRecord_quantity_positive`（`quantity > 0`）

dev/test 均已应用，共 16 条迁移。

## 后端接口

| 方法 | 路径 | 角色 | 说明 |
| --- | --- | --- | --- |
| POST | `/api/v1/orders/:id/dispatch-packing` | 管理员 | `QC_DONE → PACKING`；放行量必须大于 0 |
| POST | `/api/v1/orders/:id/packing-records` | 包装 | 需 `Idempotency-Key`；单明细；累计不得超过放行量 |
| GET | `/api/v1/orders/:id/packing-summary` | 管理员/包装 | 订单级与明细级累计 |
| GET | `/api/v1/orders/:id/packing-records` | 管理员/包装 | 包装记录 |
| GET | `/api/v1/tablet/packing/queue` | 包装 | 待包装队列 |

关键规则：

- `remaining = SUM(Inspection.passedQuantity) − SUM(PackingRecord.quantity)`，在事务内锁订单行后计算。
- 登记前必须 `PACKING`；未下发返回 `PACKING_NOT_DISPATCHED`。
- 超量返回 `PACKING_EXCEEDS_PASSED`，details 包含放行、已包、剩余与本次请求量。
- 幂等 scope 为 `packing-record`，同键同体重放首次响应并带 `idempotency-replayed: true`。
- 操作全部写审计：`packing.dispatch`、`packing.create`。

## 前端

- 管理员订单详情新增“包装”段：状态、已放行/已包装/剩余、记录表；`DISPATCH_PACKING` 时显示“下发包装”。
- 包装现场 `/tablet/packing` 重写：待包装卡片、进度、包装弹窗、默认数量为剩余、5 秒超时后显示“结果未知”并支持同键重试；成功后刷新队列。
- 使用 `sessionStorage` 保存未确认的幂等键，刷新后仍可查询/重试。

## 测试

`backend/tests/integration/packings.test.ts` 共 9 项：

1. 角色权限：匿名 401，包装不能下发，品控不能读队列，管理员不能读队列。
2. 仅 PASS 后可下发，订单转 `PACKING`，审计 1 条。
3. 未下发直接包装返回 409。
4. 全量 100 成功、幂等重放同 ID、队列移除、审计 1 条。
5. 超量 101 返回 409，累计不变；满量后再 1 件仍 409。
6. 部分 60+40 成功，再 1 件 409。
7. 未放行质检不增加可包装量，第二单 `passed=0` 且下发 409。
8. 非法数量 0/-1/1.5、未知订单、角色读取权限。
9. 数据库 CHECK 拒绝 `quantity=0`。

全量结果：**18 文件 172 项通过**（约 62 秒）。

测试稳定性调整：测试连接池从 `connection_limit=3` 再降到 **1**。`verify.cmd` 通过管道捕获输出时，多个 Prisma 引擎同时建立连接曾导致 `Can't reach database server`；单连接池配合 `maxWorkers: 1` 后全量稳定通过。

## A14 验收

详见 `tests/reports/A14.md`：

- 包装 100 件成功，`packed=100/remaining=0`。
- 再包 1 件返回 409 `PACKING_EXCEEDS_PASSED`，累计仍 100。
- 未放行质检订单 `passed=0`，不能下发包装。
- 数据库：包装记录 1 行、审计 1 行、订单 `PACKING`、累计 100。
- 截图：`T20-admin-ready.png`、`T20-admin-dispatched.png`、`T20-packing-queue.png`、`T20-packing-modal.png`、`T20-packing-success.png`、`T20-packing-done.png`。

## 已知限制

- 一单一个产品明细，多明细不支持（F）。
- 不支持对同一订单分批下发包装；完成包装后订单保持 `PACKING`，等 T21 发货推进。
- 队列按交期排序；测试库可能残留历史待包装订单，不影响按订单号操作。
- 未实现包装撤回或冲销；错误登记当前只能通过后续数据修复处理（M 范围外）。

## 后续

- T21：发货登记与“可发货 = 已包装 − 已发”闸门、A15。
- T22：状态机与操作时间线。
- T23：现场四队列整合。
