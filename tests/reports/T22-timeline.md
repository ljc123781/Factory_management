# T22 状态投影、订单事件与时间线

日期：2026-11-08 ｜ 需求：R16（M）、R12（M 拒绝撤销）、R06（M 不适用）｜ 验收：A23

## 结论

T22 已完成并通过验收。订单状态仍只由业务动作推动，但动作判定、状态迁移与事件记录已收敛为后端统一策略：

- 新增只追加的 `OrderEvent`，采购、到货、生产、质检、包装、发货在原业务事务内写入真实事件。
- `operation-summary` 的 `allowedActions` 改由 `backend/src/orders/state.ts` 集中计算。
- 新增管理员时间线接口与页面，返回九阶段投影和 13 类事件。
- 直接 `PATCH /api/v1/orders/:id` 改状态返回 409，不提供撤销/删除入口。
- 电镀在 M 版恒为 `NOT_APPLICABLE`，不生成任何电镀事件。

## 实现

### 事件模型

迁移：`backend/prisma/migrations/20261108062538_t22_order_events`（dev/test 均已应用，共 19 条迁移）。

| 字段 | 说明 |
| --- | --- |
| `orderId` | 所属订单，级联删除 |
| `type` | 13 类事件之一 |
| `actorId` / `actorRole` | 操作者与操作时角色；账号删除后 `SetNull` |
| `resourceType` / `resourceId` | 实际业务资源，例如 `PurchaseOrder` / `Arrival` / `ProductionFeedback` |
| `quantity` | 本次动作数量 |
| `fromStatus` / `toStatus` | 本次动作造成的状态迁移 |
| `metadata` | 单号、累计值等辅助信息，不含敏感字段 |
| `createdAt` | 业务事务内时间 |

索引：`(orderId, createdAt)`、`(type, createdAt)`。事件没有修改/删除接口，也不为 T22 之前的历史订单伪造回填。

### 集中状态策略

`backend/src/orders/state.ts`：

- `ORDER_ACTIONS`：`CREATE_PURCHASE`、`RECEIVE_PURCHASE`、`DISPATCH_PRODUCTION`、`DISPATCH_QC`、`DECIDE_QC`、`DISPATCH_PACKING`、`TRIGGER_SHIPMENT`。
- `deriveAllowedActions(status, aggregates)`：同时看状态与已采购、已到货、生产完工、质检已录入、已放行、已包装数量。
- `ALLOWED_TRANSITIONS` + `assertTransition`：业务动作只能按八态链推进，非法迁移抛 409 `INVALID_STATUS_TRANSITION`。

订单、采购、到货、生产、质检、包装、发货路由均不再各自维护一份“下一步能做什么”的判断。

### 事件写入

| 业务动作 | 事件 | 资源 |
| --- | --- | --- |
| 创建订单 | `ORDER_CREATED` | Order |
| 创建采购单 | `PURCHASE_CREATED` | PurchaseOrder |
| 到货登记 | `ARRIVAL_RECORDED` | Arrival |
| 下发生产 | `PRODUCTION_DISPATCHED` | ProductionOrder |
| 生产报工 | `PRODUCTION_REPORTED` | ProductionFeedback |
| 下发质检 | `QC_DISPATCHED` | Inspection |
| 品控录入 | `QC_RECORDED` | InspectionResult |
| 管理员放行 | `QC_PASSED` | Inspection |
| 下发包装 | `PACKING_DISPATCHED` | Order |
| 包装登记 | `PACKING_RECORDED` | PackingRecord |
| 触发发货 | `SHIPMENT_TRIGGERED` | Order |
| 发货登记 | `SHIPMENT_RECORDED` | Shipment |
| 足量完成 | `ORDER_COMPLETED` | Order |

### 时间线

`GET /api/v1/orders/:id/timeline`（仅管理员）：

- `order`：单号、状态、客户、交期、创建时间。
- `events`：按 `createdAt` 升序，含操作者姓名/邮箱/角色、资源类型/ID、数量、前后状态、metadata。
- `stages`：固定九阶段 `ORDER / PURCHASE / ARRIVAL / PRODUCTION / QC / PACKING / SHIPPING / COMPLETED / ELECTROPLATING`，状态为 `PENDING / ACTIVE / DONE / NOT_APPLICABLE`。

电镀阶段由 `backend/src/orders/timeline.ts` 固定为 `NOT_APPLICABLE`，备注“M 版本不启用电镀工序”；阶段状态只由后端 `key/state` 决定，前端不使用中文标题推断。

### 前端

`frontend/src/pages/admin/orders/OrderTimeline.tsx`：

- Steps 纵向展示九阶段，直接消费后端 `stage.state`。
- 事件 Timeline 展示中文标签、原始 `event.type`、数量、操作者姓名/邮箱、资源类型/ID、北京时间。
- 卡片内提供刷新；加载失败显示明确错误，不伪造空数据。

`OrderDetailPage.tsx` 在订单信息之后、采购信息之前插入时间线。

### 明确拒绝

- `PATCH /api/v1/orders/:id` 对管理员同样返回 409 `STATUS_CHANGE_NOT_ALLOWED`。
- 不提供订单撤销/删除接口；M 版 R12 按“未支持的撤销明确拒绝”处理。
- 非管理员访问时间线返回 403；订单不存在返回 404。

## 验证

### 自动化测试

新增 `backend/tests/integration/order-timeline.test.ts`（5 项）：

1. 完整流程写入 13 类事件，类型顺序、资源、操作者、状态迁移与时间均正确。
2. 九阶段顺序正确，除电镀外均为 `DONE` 且有完成时间。
3. 电镀 `NOT_APPLICABLE`，事件流无电镀类型。
4. 新订单 `allowedActions` 为 `CREATE_PURCHASE`，阶段为 ORDER DONE / PURCHASE ACTIVE / ARRIVAL PENDING。
5. 时间线权限：匿名 401、品控 403、未知订单 404；直接 PATCH 返回 409。

全量结果：**20 个测试文件、186 项全部通过**（T21 为 19/181）。`pnpm -r typecheck` 与 `pnpm -C frontend build` 通过（3174 modules，1,317.14 kB，gzip 411.13 kB）。

### A23 浏览器与 HTTP

验收订单：`ORD-20261108-0012`（100 件，完整走完下单→采购→到货→生产→质检→放行→包装→发货），状态 `COMPLETED`。

13 项检查全部通过：

- 13 个事件类型及顺序完整，资源 ID、操作者、时间非空。
- 操作者覆盖管理员、物流、生产、品控、包装账号。
- 九阶段全部 `DONE`，电镀 `NOT_APPLICABLE`，无伪电镀事件。
- 管理员直接 PATCH 返回 409 `STATUS_CHANGE_NOT_ALLOWED`，订单仍为 `COMPLETED`。
- 前端显示 9 个阶段、13 个原始事件类型，四类现场操作者邮箱可见。
- 修改首个阶段的中文标签文本后，阶段状态与事件类型投影保持不变；再次请求 API，`stages` 与修改前完全一致。

证据：

- `tests/reports/evidence/A23-browser.json`
- `tests/reports/evidence/T22-order-timeline.png`
- `tests/reports/evidence/T22-order-timeline-events.png`
- 复现脚本：`tests/reports/evidence/a23-run.mjs`

## 已知限制

- M 版不启用电镀；电镀阶段固定“不适用”，不提供电镀订单、厂商或收发接口。
- 不提供撤销/删除；F 安全撤销未选做。
- 时间线仅管理员可见，未开放给现场角色。
- T22 之前的订单没有历史事件，未做伪造回填；这些订单仍有状态与业务记录，但事件流从 T22 后开始完整。
- 事件只追加，不提供修正/删除接口；异常处置留待 R22。
- F 混合批次、跨部门流转未选做，A23 第 4 步不执行。
