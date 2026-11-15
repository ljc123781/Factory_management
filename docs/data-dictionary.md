# 数据字典（身份、主数据、订单、生产、质检、包装、发货、库存、附件、通知、看板与异常）

版本：v1.5（2026-11-13，T32 审计）｜ 对应实现：`backend/prisma/schema.prisma`
范围：R01 身份、R02 主数据、R03 订单模型、R04 采购、R05 到货、R07 生产、R09 质检、R10 包装、R11 发货、R13/R14 库存、R16 订单事件、R17 订单附件、R19 订单导出、R20 通知、R21 看板、R22 异常上报、R23 审计。

## 约定

- 主键统一为 UUID 字符串；不把展示编码当外键。
- 创建/更新时间由数据库与 Prisma 维护；接口输出 ISO 8601 UTC。
- 主数据停用采用“软停用”：`active=false` + `deletedAt` 时间；**没有物理删除接口**。
- 金额一律整数分（`...Cents`），本阶段主数据不含金额。
- 审计日志只追加；快照写入前经过 `redact()`，密码、令牌、Cookie 等不会落库。

## 身份

### Department（部门）

| 字段 | 类型 | 约束/说明 |
| --- | --- | --- |
| `id` | text | 主键，UUID |
| `code` | text | 唯一，如 `PROD-A` |
| `name` | text | 唯一，显示名 |
| `category` | enum | `PRODUCTION` / `LOGISTICS` / `QC` / `PACKAGING` |
| `active` | boolean | 默认 true |
| `deletedAt` | timestamp? | 软停用时间 |
| `createdAt` / `updatedAt` | timestamp | 审计时间 |

索引：`(category, active)`、`(active, deletedAt)`。员工与账号通过 `departmentId` 引用；有引用时禁止停用。

### Employee（员工）

| 字段 | 类型 | 约束/说明 |
| --- | --- | --- |
| `id` | text | 主键 |
| `employeeNo` | text | 唯一工号 |
| `name` | text | 姓名；允许重名，用 `employeeNo` 区分 |
| `phone` | text? | 联系方式 |
| `departmentId` | text | 外键 → Department，`onDelete: Restrict` |
| `active` / `deletedAt` | boolean / timestamp? | 软停用 |
| `createdAt` / `updatedAt` | timestamp | 审计时间 |

索引：`(departmentId, active)`、`(active, deletedAt)`、`(name)`。员工是业务人员主数据，**不是登录账号**。

### AdminUser（登录账号）

| 字段 | 类型 | 约束/说明 |
| --- | --- | --- |
| `id` | text | 主键 |
| `email` | text | 唯一，登录名；存储前转小写 |
| `passwordHash` | text | scrypt 哈希，格式见 `backend/src/auth/password.ts`；绝不返回 |
| `name` | text | 显示名 |
| `role` | enum | `ADMIN` / `LOGISTICS` / `PRODUCTION` / `QC` / `PACKAGING` |
| `departmentId` | text? | 管理员为空；现场角色必须指向匹配类别的有效部门 |
| `active` | boolean | 停用后下一次请求即失效 |
| `createdAt` / `updatedAt` | timestamp | 审计时间 |

索引：`(role, active)`、`(departmentId)`。角色每次请求从数据库读取，不信任 Cookie/JWT 中的角色。

### Session（会话）

| 字段 | 类型 | 约束/说明 |
| --- | --- | --- |
| `id` | text | 主键 |
| `tokenHash` | text | 唯一，SHA-256(token)；原始 token 只在 HttpOnly Cookie 中 |
| `userId` | text | 外键 → AdminUser，`onDelete: Cascade` |
| `expiresAt` | timestamp | 过期时间，默认 12 小时 |
| `revokedAt` | timestamp? | 退出/撤销时间 |
| `lastSeenAt` | timestamp | 每 5 分钟异步刷新 |
| `ip` / `userAgent` | text? | 审计辅助信息 |
| `createdAt` | timestamp | 创建时间 |

索引：`(userId, expiresAt)`、`(expiresAt)`。过期/撤销/账号停用/部门失配都会使会话解析失败。

## 主数据

### Customer（客户）

| 字段 | 类型 | 约束/说明 |
| --- | --- | --- |
| `id` | text | 主键 |
| `code` | text | 唯一客户编码 |
| `name` | text | 唯一客户名称；改名不影响历史订单快照 |
| `contactName` | text? | 联系人 |
| `phone` | text? | 联系方式 |
| `active` / `deletedAt` | boolean / timestamp? | 软停用 |
| `createdAt` / `updatedAt` | timestamp | 审计时间 |

索引：`(active, deletedAt)`、`(name)`。

### Supplier（供应商）

字段、唯一约束与索引同 Customer（`code`、`name` 唯一）。M 阶段采购时手选有效供应商，不做默认供应商或多供应商集合。

### Part（配件）

| 字段 | 类型 | 约束/说明 |
| --- | --- | --- |
| `id` | text | 主键 |
| `code` | text | 唯一配件编码 |
| `name` | text | 配件名称 |
| `spec` | text | 规格 |
| `unit` | text? | 计量单位 |
| `active` / `deletedAt` | boolean / timestamp? | 软停用 |
| `createdAt` / `updatedAt` | timestamp | 审计时间 |

唯一约束：`(name, spec)` —— 同名不同规格是两种配件。索引：`(active, deletedAt)`、`(name)`。

## 订单

### Order（订单）

| 字段 | 类型 | 约束/说明 |
| --- | --- | --- |
| `id` | text | 主键，UUID，永久内部身份 |
| `orderNo` | text | 唯一展示号，`ORD-YYYYMMDD-0001`，按北京自然日生成 |
| `customerId` | text | 外键 → Customer，`onDelete: Restrict` |
| `customerCode` / `customerName` | text | 建单时的客户快照，后续改名不改历史 |
| `customerContactName` / `customerPhone` | text? | 联系人/电话快照 |
| `dueDate` | timestamp | 交期；按北京时间自然日解释 |
| `status` | enum | `PENDING_PURCHASE` 起步，见订单状态机 |
| `remark` | text? | 备注 |
| `createdById` | text | 外键 → AdminUser，`onDelete: Restrict` |
| `createdAt` / `updatedAt` | timestamp | 审计时间 |

索引：`(status, createdAt)`、`(customerId, createdAt)`、`(dueDate)`、`(createdAt, id)`。列表固定 `createdAt desc, id desc`，不按单号字符串排序。

### OrderItem（订单明细）

| 字段 | 类型 | 约束/说明 |
| --- | --- | --- |
| `id` | text | 主键，稳定 itemId |
| `orderId` | text | 外键 → Order，`onDelete: Cascade` |
| `partId` | text | 外键 → Part，`onDelete: Restrict` |
| `productCode` / `productName` / `productSpec` | text | 建单时产品快照 |
| `quantity` | integer | `CHECK quantity > 0`，正整数 |
| `unitPriceCents` | integer | `CHECK unitPriceCents >= 0`，整数分 |
| `createdAt` | timestamp | 创建时间 |

索引：`(orderId)`、`(partId)`。行金额由 `quantity * unitPriceCents` 计算，不在数据库另存一份可漂移的合计。

### SequenceCounter（展示号计数器）

| 字段 | 类型 | 约束/说明 |
| --- | --- | --- |
| `key` | text | 主键，如 `order:20261106` |
| `value` | integer | 当日已分配的最大序号 |
| `updatedAt` | timestamp | 更新时间 |

分配使用 `INSERT ... ON CONFLICT (key) DO UPDATE SET value = value + 1 RETURNING value`，与建单在同一事务；回滚会一并回滚计数。并发下不重复，但允许因回滚产生空号。

### 订单状态

`PENDING_PURCHASE → PURCHASING → IN_PRODUCTION → PENDING_QC → QC_DONE → PACKING → SHIPPING → COMPLETED`

状态只由业务动作推动，不提供通用 `PATCH status`；每次动作仍需按数量闸门和角色重新校验。M 阶段不实现 `PARTIAL_ARRIVED` 等 F 分支。

### OrderEvent（订单事件）

| 字段 | 类型 | 约束/说明 |
| --- | --- | --- |
| `id` | text | 主键，UUID |
| `orderId` | text | 外键 → Order，`onDelete: Cascade` |
| `type` | text | 事件类型，见下表 |
| `actorId` | text? | 操作账号 → AdminUser，`onDelete: SetNull` |
| `actorRole` | enum? | 操作时角色快照 |
| `resourceType` / `resourceId` | text | 实际业务资源类型与 ID，不用订单 ID 冒充 |
| `quantity` | integer? | 与事件相关的数量 |
| `fromStatus` / `toStatus` | enum? | 本次动作造成的状态迁移 |
| `metadata` | json? | 单号、累计值等辅助信息；不存密码/令牌 |
| `createdAt` | timestamp | 事件发生时间（业务事务内） |

索引：`(orderId, createdAt)`、`(type, createdAt)`。事件只追加，不提供修改/删除接口；历史订单在 T22 之前没有事件，不做伪造回填。

事件类型：`ORDER_CREATED`、`PURCHASE_CREATED`、`ARRIVAL_RECORDED`、`PRODUCTION_DISPATCHED`、`PRODUCTION_REPORTED`、`QC_DISPATCHED`、`QC_RECORDED`、`QC_PASSED`、`PACKING_DISPATCHED`、`PACKING_RECORDED`、`SHIPMENT_TRIGGERED`、`SHIPMENT_RECORDED`、`ORDER_COMPLETED`。M 版没有电镀事件。

### 时间线投影

时间线不是独立事实表，而是 `Order.status + 业务记录累计 + OrderEvent` 的只读投影。九阶段顺序固定为 `ORDER → PURCHASE → ARRIVAL → PRODUCTION → QC → PACKING → SHIPPING → COMPLETED → ELECTROPLATING`；`ELECTROPLATING` 恒为 `NOT_APPLICABLE`，不生成完成事件。阶段状态不依赖前端中文标签。

### 订单利润口径（派生，无独立表）

R15 的订单利润是只读聚合，不新增 `Profit` 表，也不改写任何业务记录：

| 组成 | 来源 | 计算 |
| --- | --- | --- |
| 销售额 | `OrderItem` 建单快照 | Σ `quantity × unitPriceCents` |
| 采购成本 | `PurchaseItem` | Σ `quantity × unitPriceCents`；按实际采购量计入，不按订单量分摊 |
| 生产成本 | `ProductionFeedback` × `ProductionOrder.processUnitPriceCents` | Σ 有效报工数量 × 工序单价 |
| 订单毛利 | 以上三项 | 销售额 − 采购成本 − 生产成本 |

- 金额全部为整数分；毛利允许为负，不归零、不截断。
- 毛利率按基点计算：`Math.round(毛利 × 10000 ÷ 销售额)`，再除以 100 得到百分比；销售额为 0 时毛利率为 0，禁止 `NaN`。
- 采购 120 件、报工 100 件时分别按 120 和 100 计入，不做库存或损耗假设。
- 利润不触发库存变动、不写审计、不生成会计凭证；响应固定带“不等同于最终财务利润”的免责声明。
- 数据一致性来自读取时的快照字段，不依赖实时重算主数据价格。

## 采购

### PurchaseOrder（采购单）

| 字段 | 类型 | 约束/说明 |
| --- | --- | --- |
| `id` | text | 主键，UUID |
| `purchaseNo` | text | 唯一展示号，`PO-YYYYMMDD-0001`，按北京自然日生成 |
| `orderId` | text | 外键 → Order，**唯一**；数据库保证一单一采购 |
| `supplierId` | text | 外键 → Supplier，`onDelete: Restrict` |
| `supplierCode` / `supplierName` | text | 建单时供应商快照 |
| `supplierContact` / `supplierPhone` | text? | 联系人/电话快照 |
| `status` | enum | `ORDERED`（已下单）/ `PARTIALLY_ARRIVED` / `ARRIVED` |
| `remark` | text? | 备注 |
| `createdById` | text | 外键 → AdminUser，`onDelete: Restrict` |
| `createdAt` / `updatedAt` | timestamp | 审计时间 |

索引：`(supplierId, createdAt)`、`(createdAt, id)`。

### PurchaseItem（采购明细）

| 字段 | 类型 | 约束/说明 |
| --- | --- | --- |
| `id` | text | 主键 |
| `purchaseOrderId` | text | 外键 → PurchaseOrder，`onDelete: Cascade` |
| `orderItemId` | text | 外键 → OrderItem，`onDelete: Restrict`；建单时校验属于同一订单 |
| `partId` | text | 外键 → Part，`onDelete: Restrict`；采购配件 |
| `partCode` / `partName` / `partSpec` | text | 建单时配件快照 |
| `partUnit` | text? | 单位快照 |
| `quantity` | integer | `CHECK quantity > 0` |
| `unitPriceCents` | integer | `CHECK unitPriceCents >= 0`，整数分 |
| `createdAt` | timestamp | 创建时间 |

索引：`(purchaseOrderId)`、`(orderItemId)`、`(partId)`。采购总额由明细 `quantity * unitPriceCents` 求和，不改写订单金额。

### 采购状态

`ORDERED → PARTIALLY_ARRIVED → ARRIVED`。每登记一次到货，按该采购明细累计 `SUM(Arrival.quantity)` 推进；到齐后为 `ARRIVED`。订单状态仍由后续生产下发推进，到货不会直接把订单改成 `IN_PRODUCTION`。

### Arrival（到货记录）

| 字段 | 类型 | 约束/说明 |
| --- | --- | --- |
| `id` | text | 主键，UUID |
| `purchaseItemId` | text | 外键 → PurchaseItem，`onDelete: Restrict` |
| `quantity` | integer | `CHECK quantity > 0` |
| `arrivedAt` | timestamp | 实际到货时间，默认服务端当前时间 |
| `remark` | text? | 备注，最多 500 字 |
| `createdById` | text | 外键 → AdminUser，`onDelete: Restrict` |
| `createdAt` | timestamp | 落库时间 |

索引：`(purchaseItemId, arrivedAt)`、`(createdById)`。累计到货量由 `SUM(quantity)` 计算，不冗余存储；幂等键与响应快照存放在 `IdempotencyRecord`（scope `purchase-arrival`），因此重试不会重复插行。

## 生产

### ProductionOrder（生产任务）

| 字段 | 类型 | 约束/说明 |
| --- | --- | --- |
| `id` | text | 主键，UUID |
| `orderId` | text | 外键 → Order，`onDelete: Restrict` |
| `orderItemId` | text | 外键 → OrderItem，**唯一**；每张订单明细只能下发一次 |
| `departmentId` | text | 外键 → Department，`onDelete: Restrict`；必须是生产类别 |
| `departmentName` | text | 下发时部门名称快照 |
| `productCode` / `productName` / `productSpec` | text | 成品快照 |
| `sourcePartId` / `sourcePartCode` / `sourcePartName` / `sourcePartSpec` | text? | 来源采购配件与快照 |
| `processName` | text | 工艺名称，最多 60 字 |
| `quantity` | integer | `CHECK quantity > 0`；M 版等于订单明细数量 |
| `processUnitPriceCents` | integer | `CHECK >= 0`，整数分 |
| `unitPriceVisible` | boolean | 是否向生产角色展示工艺单价 |
| `status` | enum | `PENDING` / `IN_PROGRESS` / `COMPLETED` |
| `dueDate` | timestamp | 订单交期快照 |
| `createdById` | text | 外键 → AdminUser，`onDelete: Restrict` |
| `createdAt` / `updatedAt` | timestamp | 时间戳 |

索引：`(status, createdAt)`、`(departmentId, status)`、`(orderId)`、`(createdById)`。

### ProductionFeedback（生产反馈）

| 字段 | 类型 | 约束/说明 |
| --- | --- | --- |
| `id` | text | 主键，UUID |
| `productionOrderId` | text | 外键 → ProductionOrder，`onDelete: Restrict` |
| `quantity` | integer | `CHECK quantity > 0` |
| `note` | text? | 备注，最多 500 字 |
| `reportedById` | text | 外键 → AdminUser，`onDelete: Restrict` |
| `createdAt` | timestamp | 反馈时间 |

索引：`(productionOrderId, createdAt)`、`(reportedById)`。完成量由 `SUM(quantity)` 计算，不冗余存储；报工幂等记录 scope 为 `production-feedback`。

### 生产状态

`PENDING → IN_PROGRESS → COMPLETED`。首次报工但未满量转 `IN_PROGRESS`，累计达到 `quantity` 转 `COMPLETED`；完工后拒绝继续报工。

## 质检

### Inspection（质检单）

| 字段 | 类型 | 约束/说明 |
| --- | --- | --- |
| `id` | text | 主键，UUID |
| `orderId` | text | 外键 → Order，`onDelete: Restrict` |
| `productionOrderId` | text | 外键 → ProductionOrder，**唯一**；一个生产任务只能下发一次 |
| `quantity` | integer | 可检数量，`CHECK quantity > 0`；M 版等于生产任务量 |
| `passedQuantity` | integer | 已放行数量，`CHECK >= 0 且 <= quantity`；默认 0 |
| `status` | enum | `PENDING` / `RECORDED` / `PASSED` |
| `decision` | enum? | `PASS` / `REWORK` / `SCRAP`；M 版只写 PASS |
| `note` | text? | 备注 |
| `createdById` | text | 外键 → AdminUser（`InspectionCreatedBy`） |
| `decidedById` / `decidedAt` | text? / timestamp? | 决策人与时间 |
| `createdAt` / `updatedAt` | timestamp | 时间戳 |

索引：`(status, createdAt)`、`(orderId, createdAt)`、`(createdById)`。

### InspectionResult（检验结果）

| 字段 | 类型 | 约束/说明 |
| --- | --- | --- |
| `id` | text | 主键，UUID |
| `inspectionId` | text | 外键 → Inspection，**唯一** |
| `inspectedQuantity` | integer | 检验量，`CHECK > 0` |
| `qualifiedQuantity` | integer | 合格量，`CHECK >= 0` |
| `unqualifiedQuantity` | integer | 不合格量，`CHECK >= 0`；M 版必须为 0 |
| `note` | text? | 备注，最多 500 字 |
| `recordedById` | text | 外键 → AdminUser（`InspectionRecordedBy`） |
| `createdAt` | timestamp | 录入时间 |

数据库 CHECK：`qualifiedQuantity + unqualifiedQuantity = inspectedQuantity`；`inspectedQuantity <= Inspection.quantity` 由应用层与状态机保证。索引：`(recordedById)`。

### 质检状态

`PENDING`（待录入）→ `RECORDED`（已录入，待决策）→ `PASSED`（已放行）。录入不增加 `passedQuantity`；只有管理员 PASS 才把合格量写入可包装供给，订单转 `QC_DONE`。重复 PASS 幂等，不重复累加。

## 包装

### PackingRecord（包装记录）

| 字段 | 类型 | 约束/说明 |
| --- | --- | --- |
| `id` | text | 主键，UUID |
| `orderId` | text | 外键 → Order，`onDelete: Restrict` |
| `orderItemId` | text | 外键 → OrderItem，`onDelete: Restrict` |
| `quantity` | integer | 本次包装数量，`CHECK quantity > 0` |
| `remark` | text? | 备注，最多 500 字 |
| `packedById` | text | 外键 → AdminUser（`PackingPackedBy`） |
| `packedAt` | timestamp | 包装时间，默认当前时间 |
| `createdAt` | timestamp | 记录创建时间 |

索引：`(orderId, packedAt)`、`(packedById)`。包装记录追加后不修改；已包装累计为 `SUM(quantity)`，可包装剩余为 `SUM(Inspection.passedQuantity) - SUM(PackingRecord.quantity)`，由服务端在同一事务内计算。

M 版不建包装下发表：管理员下发动作直接把订单从 `QC_DONE` 改为 `PACKING`，`PACKING` 状态本身即“已下发”闸门；发货完成后订单转 `COMPLETED`。

## 发货

### Shipment（发货记录）

| 字段 | 类型 | 约束/说明 |
| --- | --- | --- |
| `id` | text | 主键，UUID |
| `orderId` | text | 外键 → Order，`onDelete: Restrict` |
| `orderItemId` | text | 外键 → OrderItem，`onDelete: Restrict` |
| `quantity` | integer | 本次发货数量，`CHECK quantity > 0` |
| `remark` | text? | 备注，最多 500 字 |
| `shippedById` | text | 外键 → AdminUser（`ShipmentShippedBy`） |
| `shippedAt` | timestamp | 发货时间，默认当前时间 |
| `createdAt` | timestamp | 记录创建时间 |

索引：`(orderId, shippedAt)`、`(shippedById)`。发货记录只追加，不修改；已发货累计为 `SUM(quantity)`。

M 版同样不建发货下发表：管理员触发动作把订单从 `PACKING` 改为 `SHIPPING`，`SHIPPING` 即“物流可登记”的闸门。可发货量在服务端事务内计算为：

```text
min(SUM(passedQuantity) - SUM(shipment.quantity),
    orderedQuantity - SUM(shipment.quantity))
```

足量发货后订单自动 `COMPLETED`，写 `order.complete` 审计；不单独做签收状态。

## 库存（R13/R14）

库存只由管理员手工调整；到货、生产、包装、发货不写这三张表。库存当前值一张行，流水只追加，不修改或删除。

### PartInventory（配件库存）

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `partId` | uuid | 配件主数据；唯一，一个配件最多一行库存 |
| `quantity` | int | 当前数量，默认 0，数据库 CHECK 非负 |
| `version` | int | 每次成功调整 +1，供审计对照 |
| `createdAt` / `updatedAt` | timestamp | 建账与最近变动时间 |

索引：`(partId)` 唯一、`(quantity)`。删除配件受 `Restrict` 保护。

### ProductInventory（成品库存）

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `productKey` | text | 成品稳定身份，唯一；可由名称+规格派生 `AUTO-<sha256 前 24 位>` |
| `productName` / `productSpec` | text | 建账时快照，后续改名不改写流水 |
| `sourceOrderId` | uuid? | 可选来源订单；订单删除时 `SetNull` |
| `quantity` | int | 当前数量，非负 |
| `version` | int | 每次成功调整 +1 |

索引：`(productKey)` 唯一、`(productName)`、`(quantity)`、`(sourceOrderId)`。

### InventoryLog（库存流水）

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `kind` | `PART` / `PRODUCT` | 流水类型 |
| `partInventoryId` / `productInventoryId` | uuid? | 库存行；与 kind 对应，单一 owner |
| `partId` / `productKey` | text? | 业务身份快照 |
| `productName` / `productSpec` | text | 名称/规格快照 |
| `sourceOrderId` | uuid? | 可选来源订单 |
| `before` / `delta` / `after` | int | 调整前、变动、调整后；`delta != 0` 且 `before + delta = after` |
| `reason` | text | 管理员填写的原因，非空，≤200 |
| `actorId` / `actorRole` | uuid / Role | 操作者快照 |
| `idempotencyKey` | text? | 对应 `IdempotencyRecord`，便于追溯重放 |
| `createdAt` | timestamp | 发生时间 |

索引：`(kind, createdAt)`、`(partInventoryId, createdAt)`、`(productInventoryId, createdAt)`、`(partId, createdAt)`、`(idempotencyKey)`。约束：`quantity >= 0`、`delta != 0`、`before + delta = after`、单一 owner、`reason` 非空。

### 并发口径

- 已有行用单条条件 `UPDATE ... WHERE quantity + delta >= 0 RETURNING`；未更新到行时区分 `STOCK_INSUFFICIENT` 与 `STOCK_NOT_FOUND`。
- 无行且正数时用 `INSERT ... ON CONFLICT DO UPDATE ... WHERE quantity + delta >= 0`；并发首建收敛到唯一身份。
- 库存、流水、审计、幂等记录同事务；失败整体回滚。

### OrderAttachment（订单附件）

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `id` | text | 主键，UUID |
| `orderId` | text | 所属订单；订单删除级联 |
| `originalName` | text | 原始文件名（NFC，≤200），仅元数据 |
| `storageKey` | text | 唯一存储键：`orders/<orderId>/<uuid><ext>` |
| `mimeType` | text | 归一后的声明 MIME |
| `extension` | text | 小写扩展名，含点 |
| `sizeBytes` | int | 实际字节数，>0 且 ≤ 配置上限 |
| `uploadedById` | text | 上传管理员；账号有附件时 Restrict |
| `createdAt` | timestamp | 上传时间 |
| `deletedAt` | timestamp? | 软删除时间；空表示有效 |
| `deletedById` | text? | 删除管理员；账号删除时 SetNull |

索引：`(orderId, deletedAt)`、`(createdAt)`；`storageKey` 唯一。物理文件位于 `UPLOAD_DIR/orders/<orderId>/`，文件名由服务端 UUID 生成，原始名不参与路径。软删除只写时间与操作者并追加审计，物理文件保留。允许 PDF/PNG/JPG/JPEG/XLSX，默认上限 5 MiB；扩展名、MIME、Magic bytes 三层校验。

### 订单导出（R19，派生只读）

- 不新增表：导出是一次 `Order + OrderItem` 读取的内存快照，复用订单列表的 `search/status` 条件。
- 行数等于匹配订单数（不是明细行数）；金额为各明细 `quantity × unitPriceCents` 的合计，文件单元格按元显示，数据库仍以整数分保存。
- 列中的产品、规格、数量取订单明细快照；M 版每单一条明细。空结果只保留表头，不写样例数据。
- 导出不改变库存、不写审计业务事件；只由管理员触发，响应禁止缓存。

### Notification（通知，R20）

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `id` | text | 主键，UUID |
| `recipientId` | text | 接收管理员；账号删除级联 |
| `eventId` | text | 对应 OrderEvent；事件删除级联 |
| `orderId` | text | 关联订单；订单删除级联 |
| `type` | text | 事件类型（13 类之一） |
| `title` / `body` | text | 事件发生时的中文标题/正文快照 |
| `readAt` | timestamp? | 当前接收人的已读时间；空表示未读 |
| `createdAt` | timestamp | 生成时间 |

唯一约束：`(recipientId, eventId)`，同一接收人对同一事件最多一条。索引：`(recipientId, readAt, createdAt)`、`(recipientId, createdAt)`、`(orderId)`、`(eventId)`。

生成规则：`recordOrderEvent` 与 OrderEvent 同事务，为所有 `active` 管理员批量 `createMany({ skipDuplicates: true })`；事件重放不新增事件，因此不新增通知。标记已读只写当前接收人的 `readAt`，重复调用幂等；通知不是审计日志，不替代 AuditLog。

### 看板（R21，派生只读）

- 不新增表：看板统计由 `Order`、`OrderItem`、`PurchaseOrder`、`PurchaseItem`、`ProductionOrder`、`ProductionFeedback` 实时聚合，不保存统计快照。
- 订单状态统计：按 `Order.status` 分组计数，固定返回八态（含 0）；`totalOrders` 为八项之和，M 版无负责人/日期筛选。
- 生产进度：任务数为 `ProductionOrder` 行数；下发数量为任务 `quantity` 之和；已报工数量为有效 `ProductionFeedback.quantity` 之和；进度按 `round(已报工 / 下发 × 10000)` 基点计算。无工时字段，不计算每小时产能。
- 订单毛利：逐订单按 R15 口径（销售额−采购成本−生产成本）计算，再对全部订单的三项成本求和后重算总毛利与毛利率；`byOrder` 仅用于核对与下钻，不落库。
- 空数据：三端点均返回 0/空数组，不生成样例业绩；看板查询不写审计、不改库存。

### ExceptionReport（异常上报，R22）

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `id` | text | 主键，UUID |
| `orderId` | text | 关联订单；订单删除 Restrict |
| `orderNo` / `customerName` | text | 上报时的订单号/客户名快照 |
| `productionOrderId` | text? | 可选生产任务；任务删除 SetNull |
| `productName` / `processName` | text? | 任务产品/工序快照 |
| `productionDepartmentName` | text? | 任务部门名称快照 |
| `description` | text | trim 后 5–1000 字 |
| `reporterId` | text | 上报账号；删除 Restrict |
| `reporterName` / `reporterEmail` / `reporterRole` | text/enum | 上报人快照 |
| `reporterDepartmentName` | text? | 上报人部门名称快照 |
| `createdAt` | timestamp | 上报时间 |

索引：`(orderId, createdAt)`、`(reporterId, createdAt)`、`(productionOrderId)`、`(createdAt, id)`。上报只写本表与 `AuditLog`（`exception.report`），不修改订单数量、订单状态、任务完成量或库存；本版本无处理状态/处理人字段。

### AuditLog（审计）

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `actorId` | text? | 操作者账号 ID |
| `action` | text | 如 `customer.create`、`supplier.deactivate` |
| `resourceType` / `resourceId` | text | 资源类型与 ID |
| `requestId` | text? | 与响应头 `x-request-id` 对应 |
| `result` | text | `SUCCESS` / `FAILURE` |
| `before` / `after` | json? | 脱敏前后快照 |
| `metadata` / `ip` | json? / text? | 附加上下文 |
| `createdAt` | timestamp | 事件时间 |

主数据创建、修改、停用均与业务写入在同一事务中写审计；审计失败会回滚业务。成功审计使用具体资源类型与业务动作；失败写操作在事务外由全局 `onError` 追加 `result=FAILURE`，`resourceType=HttpRequest`、`action=<method>.failed`，`metadata` 只保存 `method/path/statusCode/errorCode`，不保存请求体。通知标记已读写 `notification.read`（重复标记不重复写）。审计只追加，没有修改或删除 API；`requestId` 与响应头 `x-request-id` 对应。

## 迁移

| 迁移 | 内容 |
| --- | --- |
| `20261104141209_init` | `AppMeta` 基础设施表 |
| `20261105042117_t05_common` | 幂等记录、审计日志 |
| `20261105043735_t06_identity` | 部门、员工、账号、会话 |
| `20261105152000_t10_master_data` | 客户、供应商、配件；部门/员工软停用字段与唯一约束 |
| `20261106042406_t12_orders` | 订单、订单明细、展示号计数器 |
| `20261106042500_t12_order_checks` | 明细数量 > 0、单价分 >= 0 的 CHECK 约束 |
| `20261106140234_t15_purchases` | 采购单、采购明细、状态枚举 |
| `20261106141000_t15_purchase_checks` | 采购数量 > 0、采购单价分 >= 0 的 CHECK 约束 |
| `20261106142708_t16_arrivals` | 到货记录表与索引 |
| `20261106143000_t16_arrival_checks` | 到货数量 > 0 的 CHECK 约束 |
| `20261107050124_t18_production` | 生产任务、生产反馈表与枚举 |
| `20261107050300_t18_production_checks` | 任务/反馈数量 > 0、工艺单价分 >= 0 的 CHECK 约束 |
| `20261107053158_t19_inspections` | 质检单、检验结果表与状态/决策枚举 |
| `20261107053300_t19_inspection_checks` | 质检数量/放行量/合格+不合格恒等式的 CHECK 约束 |
| `20261108051646_t20_packing` | 包装记录表与索引 |
| `20261108051800_t20_packing_checks` | 包装数量 > 0 的 CHECK 约束 |
| `20261108054535_t21_shipments` | 发货记录表与索引 |
| `20261108054700_t21_shipment_checks` | 发货数量 > 0 的 CHECK 约束 |
| `20261108062538_t22_order_events` | 订单事件表、操作者/资源/状态快照与索引 |
| `20261108072401_t24_inventory` | 配件库存、成品库存、库存流水与枚举 |
| `20261108072412_t24_inventory_checks` | 非负、变动非零、前后等式、单一 owner、原因非空的 CHECK 约束 |
| `20261111120736_t27_order_attachments` | 订单附件表、存储键唯一、软删除字段与查询索引 |
| `20261111130209_t29_notifications` | 通知表、接收人+事件唯一、未读/列表查询索引 |
| `20261112121959_t31_exception_reports` | 异常上报表、订单/任务/上报人快照与查询索引 |
| `20261112122030_t31_exception_checks` | 描述 trim 后 5–1000 字的 CHECK 约束 |
