# T24 库存管理（R13/R14，A18/A19/A20）

日期：2026-11-08
结论：**通过**。配件与成品库存支持管理员手工增减，所有变动有不可变流水与审计；并发扣减由数据库条件更新保证不为负。

## 范围与口径

- 库存只由管理员在 `/admin/inventory` 手工调整；到货、生产、包装、发货**不会**自动改库存，也不做预占、预警或旧库存导入。
- 配件按 `partId` 唯一建账；成品按 `productKey` 唯一建账。成品不传 `productKey` 时，用规范化后的名称+规格派生 `AUTO-<sha256 前 24 位>`，保证并发首建只产生一个身份。
- 数量为非负整数；调整量 `delta` 为非零整数。首次建账只接受正数；不存在时负向调整返回 `409 STOCK_NOT_FOUND`，不隐式创建负库存。
- 每次调整在同一事务内更新库存、追加 `InventoryLog`、写 `AuditLog`、写幂等记录；失败整体回滚。

## 数据模型

| 模型 | 关键字段 | 约束 |
| --- | --- | --- |
| `PartInventory` | `partId`、`quantity`、`version` | `partId` 唯一；`quantity >= 0` |
| `ProductInventory` | `productKey`、`productName`、`productSpec`、`sourceOrderId`、`quantity`、`version` | `productKey` 唯一；`quantity >= 0`；来源订单可空 |
| `InventoryLog` | `kind`、`partInventoryId`/`productInventoryId`、`before`/`delta`/`after`、`reason`、`actorId`/`actorRole`、`idempotencyKey`、`createdAt` | 单一 owner；`delta != 0`；`before + delta = after`；原因非空 |

迁移：

- `20261108072401_t24_inventory`：三张表、枚举、索引与外键。
- `20261108072412_t24_inventory_checks`：非负、变动非零、前后等式、单一 owner、原因非空约束。
- dev 共 21 条迁移；test 库同样应用。

## API

| 方法 | 路径 | 角色 | 说明 |
| --- | --- | --- | --- |
| GET | `/api/v1/inventory/parts` | ADMIN | 启用配件 LEFT 库存；零库存返回 `inventoryId=null`；支持分页与名称/规格/编码搜索 |
| GET | `/api/v1/inventory/products` | ADMIN | 已有成品库存；带来源订单号；支持分页与搜索 |
| POST | `/api/v1/inventory/parts/adjust` | ADMIN | 配件增减；必须 `Idempotency-Key` |
| POST | `/api/v1/inventory/products/adjust` | ADMIN | 成品增减；可指定 `productKey` 或名称/规格首建 |
| GET | `/api/v1/inventory/parts/:id/logs` | ADMIN | 配件流水，倒序分页，含操作者 |
| GET | `/api/v1/inventory/products/:id/logs` | ADMIN | 成品流水，倒序分页，含操作者 |

调整成功返回 `200 { data: { inventoryId, before, delta, after, logId }, requestId }`；配件额外带 `partId`，成品额外带 `productKey`。同键同体重放原结果，同键异体返回 `409 IDEMPOTENCY_KEY_REUSED`。

错误码：`IDEMPOTENCY_KEY_REQUIRED`、`STOCK_NOT_FOUND`、`STOCK_INSUFFICIENT`、`IDEMPOTENCY_KEY_REUSED`、`SOURCE_ORDER_NOT_FOUND`、`FORBIDDEN`、`NOT_FOUND`。

## 并发实现

- 已有库存行使用单条条件更新：

```sql
UPDATE "PartInventory"
SET quantity = quantity + $delta, version = version + 1, "updatedAt" = now()
WHERE "partId" = $partId AND quantity + $delta >= 0
RETURNING id, (quantity - $delta)::int AS before, quantity::int AS after, version
```

- 没有行且 `delta > 0` 时才执行 `INSERT ... ON CONFLICT (partId) DO UPDATE ... WHERE quantity + delta >= 0`，并发首建由唯一约束收敛。
- 不先 `INSERT` 负库存候选，避免非负 CHECK 在 `ON CONFLICT` 之前拒绝；没有更新到行时再区分“库存不足”和“库存不存在”。
- 库存、流水、审计、幂等记录共用同一事务；流水不可修改或删除。

## 验证

### 后端集成测试

`backend/tests/integration/inventory.test.ts`，8 项全过：

1. 配件列表包含零库存配件，搜索命中名称/规格/编码。
2. 首建库存并写一条流水。
3. 无库存时负向调整 409，且不建负库存。
4. 数量不足时 409，库存与流水不变。
5. 同键同体重放同 `logId`，同键异体 409。
6. 两条独立键并发 -7（库存 10）只有一条成功，终值 3，仅一笔成功流水。
7. 成品并发 +1 首建只有一身份，数量 2，两条流水。
8. 非 ADMIN 403；流水含操作者。

### 浏览器证据（A18）

脚本：`tests/reports/evidence/a18-browser.mjs`；结果：`tests/reports/evidence/A18-browser.json`，`status: PASS`，14 项检查全过。

| 检查 | 结果 |
| --- | --- |
| 选取零库存配件 `PRT-A04-845445`，页面显示 0 | 通过 |
| 手工 +10 后为 10，-3 后为 7 | 通过 |
| -8 被拒绝（提示“库存不足”），仍为 7 | 通过 |
| 数量 0/原因为空被表单拒绝，仍为 7 | 通过 |
| API 流水含 10→7、原因“A18 配件出库”、操作者 | 通过 |
| 新建成品“A18验收成品755242”，+10 后为 10 | 通过 |
| 成品 -3 后为 7 | 通过 |
| 成品两条流水均含操作者 | 通过 |
| 手工维护提示可见、调整 Modal 可打开 | 通过 |

> 脚本每次自动选取当前零库存配件，避免重复运行污染基数；成品名称带时间戳，保证首次建账身份唯一。

截图：

- `tests/reports/evidence/T24-inventory-parts.png`（配件列表与搜索/操作入口）
- `tests/reports/evidence/T24-inventory-adjust.png`（调整 Modal）
- `tests/reports/evidence/T24-inventory-products.png`（成品库存与流水入口）

### A19/A20 证据

- A19：`inventory.test.ts` 第 5 项验证同键同体重放原 `logId`、同键异体（数量/资源）409；幂等记录持久化在数据库，服务重启后仍生效。
- A20：第 6 项两条独立键并发 -7（库存 10）只有一条成功、终值 3、仅一笔成功流水；第 7 项成品并发首次 +1 只产生一个身份、数量 2、两笔流水。实现使用数据库条件更新与唯一约束，非应用层先查后写。

演示数据：配件 `PRT-A04-080681` 当前 34；成品“A18 成品库存演示”20；A18 验收配件/成品各 7。

## 限制

- 不随业务单据自动增减，因此库存与到货/生产/包装/发货可能不一致；这是 M 版明确口径，不是缺陷。
- 无预占、预警、批次、库位、盘点、旧库存导入。
- 成品标识若由名称+规格派生，改名会生成新身份；需要稳定标识时应显式传入 `productKey`。
- 前端流水只读展示，不提供冲正；错误调整需再记一笔反向调整。
