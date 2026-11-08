# T21 发货登记：实现与验证

- 日期：2026-11-08
- 范围：R11 M（管理员触发发货、物流登记、完成条件、幂等重试）
- 验收场景：A15
- 交付提交：见同批次提交 `feat(shipping): shipment records and order completion with A15 evidence`

## 模型与迁移

### Shipment

| 字段 | 说明 |
| --- | --- |
| `id` | UUID 主键 |
| `orderId` | 订单外键，`Restrict` |
| `orderItemId` | 订单明细外键，`Restrict` |
| `quantity` | 本次发货数量，`CHECK > 0` |
| `remark` | 可选备注，最多 500 字 |
| `shippedById` | 物流操作者 |
| `shippedAt` / `createdAt` | 发货时间与记录时间 |

索引：`(orderId, shippedAt)`、`(shippedById)`。

设计决定：**不建发货下发表**。管理员触发动作把订单从 `PACKING` 改为 `SHIPPING`，状态本身即“已触发”闸门；物流只能在 `SHIPPING` 下登记。M 版一单一明细、一次足量发货即可。

迁移：

- `20261108054535_t21_shipments`：建表、外键与索引
- `20261108054700_t21_shipment_checks`：`Shipment_quantity_positive`（`quantity > 0`）

dev/test 均已应用，共 18 条迁移。

## 后端接口

| 方法 | 路径 | 角色 | 说明 |
| --- | --- | --- | --- |
| POST | `/api/v1/orders/:id/trigger-shipment` | 管理员 | `PACKING → SHIPPING`；必须有可发数量 |
| POST | `/api/v1/orders/:id/shipments` | 物流 | 需 `Idempotency-Key`；单明细；累计不得超过可发量 |
| GET | `/api/v1/orders/:id/shipment-summary` | 管理员/物流 | 订单级与明细级累计 |
| GET | `/api/v1/orders/:id/shipments` | 管理员/物流 | 发货记录 |
| GET | `/api/v1/tablet/logistics/queue` | 物流 | 待发货队列 |

关键规则：

- `available = min(packed − shipped, ordered − shipped)`，在事务内锁订单行后计算。
- 登记前必须 `SHIPPING`；未触发返回 `SHIPMENT_NOT_TRIGGERED`。
- 超量返回 `SHIPMENT_EXCEEDS_REMAINING`，details 同时给出订单量、包装量、已发量、两个剩余量与可发量。
- 累计发货达到订单量时订单自动 `COMPLETED`，并写 `order.complete` 审计。
- 幂等 scope 为 `shipment-record`，同键同体重放首次响应并带 `idempotency-replayed: true`。
- 操作审计：`shipment.trigger`、`shipment.create`、`order.complete`。

## 前端

- 管理员订单详情新增“发货”段：状态、应交/已包装/已发货/可发、发货记录表；`TRIGGER_SHIPMENT` 时显示“触发发货”。
- 物流现场新增 `/tablet/logistics/shipping`：待发货卡片、发货弹窗、默认数量为可发量、5 秒超时显示“结果未知”并支持刷新结果/同键重试；成功后刷新队列并提示订单完成。
- 到货登记页头部增加“发货登记”入口；两个现场页共用物流底部导航。
- 使用 `sessionStorage` 保存未确认的幂等键，刷新后仍可重试。

## 测试

`backend/tests/integration/shipments.test.ts` 共 9 项：

1. 角色权限：匿名 401，生产/品控不能发货，品控不能读汇总。
2. 仅 `PACKING` 可触发，重复触发 409。
3. 未触发直接发货 409。
4. 整单 100 发货后 `COMPLETED`、队列移除、审计 1 条。
5. 超 101 返回 409；60 后 41 仍 409；40 完成。
6. 同键重放同 ID 且仅 1 行；完成后新键 409。
7. 并发 60+60 只允许一单成功。
8. 缺键、0、-1、1.5、字符串、未知订单、角色读取权限。
9. 数据库 CHECK 拒绝 `quantity=0`。

全量结果：**19 文件 181 项通过**（约 84 秒）。

测试稳定性调整：`assertDatabaseReachable()` 的重试从 3 次提升到 20 次、间隔 500ms。全量首个测试文件启动时，本机 Prisma 引擎偶尔短暂不可达；延长重试后全量稳定通过。`connection_limit=1` 保持不变。

## A15 验收

详见 `tests/reports/A15.md`：

- 未触发发货 409；触发后进入 `SHIPPING`。
- 物流一次发货 100 件，订单自动 `COMPLETED`。
- 同键重试返回同一条发货记录，累计仍 100。
- 完成后新键发货 409；订单离开发货队列。

## 已知限制

- M 版一单只支持一个产品明细；多明细返回 `MULTI_ITEM_NOT_SUPPORTED`。
- 不支持部分包装后分批触发；触发时按当前可发量一次放行。
- 不单独做“确认收货/签收”，足量发货即完成。
- 尚无物流轨迹、承运商、运单号，属 F 范围。
