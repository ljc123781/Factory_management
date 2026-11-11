# T26 订单利润（R15，A22）

日期：2026-11-11
结论：**通过**。管理员可在订单详情查看订单口径毛利；金额全程按整数分聚合，毛利率按基点计算，零销售与负毛利边界稳定。

## 口径

| 项目 | 来源 | 计算 |
| --- | --- | --- |
| 销售额 | `OrderItem` 建单快照 | Σ `quantity × unitPriceCents` |
| 采购成本 | `PurchaseItem` | Σ `quantity × unitPriceCents`，按实际采购量计入 |
| 生产成本 | `ProductionFeedback` × 任务 `processUnitPriceCents` | Σ 有效报工数量 × 工序单价 |
| 订单毛利 | 以上三项 | 销售额 − 采购成本 − 生产成本 |

- 采购 120 件、报工 100 件时分别按 120 和 100 计入；不做订单量分摊、库存扣减或损耗假设。
- 毛利率基点 = `Math.round(毛利 × 10000 ÷ 销售额)`；销售额为 0 时返回 0，不产生 `NaN`。
- 负毛利原样返回，不归零；页面用红色强调。
- 利润是只读派生数据，无独立表、不写库存、不写审计、不生成会计凭证；固定带“不等同于最终财务利润”的免责声明。

## API

`GET /api/v1/orders/:id/profit`，仅 ADMIN；非管理员 403，订单不存在 404。

响应包含 `salesCents`、`purchaseCents`、`productionCents`、`grossProfitCents`、`grossMarginBasisPoints`、`grossMarginPercent`、`calculatedAt`、`disclaimer`，以及 `basis.orderItems` / `purchaseItems` / `productionFeedbacks` 三组明细。接口合同见 `docs/api-contract.md` v0.9。

## 实现

- `backend/src/orders/profit.ts`：纯函数 `computeProfit`，便于边界测试。
- `backend/src/routes/orders.ts`：一次查询订单明细、采购明细与生产反馈，所有金额在内存中按整数分求和。
- `frontend/src/pages/admin/OrderDetailPage.tsx`：订单详情“利润”区块，显示销售额、采购成本、生产成本、订单毛利、毛利率、计算时间与免责声明；`data-testid` 为 `order-profit`、`profit-sales`、`profit-purchase`、`profit-production`、`profit-gross`、`profit-margin`。

## 验证

### 后端测试

`backend/tests/unit/profit.test.ts`（4 项）+ `backend/tests/integration/profit.test.ts`（3 项），共 **7/7 通过**：

1. A22 精确值：1250 − 252 − 120 = 878，基点 7024，百分比 70.24。
2. 1 分销售额得到 100% 毛利率，无浮点尾差。
3. 销售额 0 时毛利 -500、毛利率 0，不出现 `NaN`。
4. 负毛利 −100 不被归零，毛利率 −10%。
5. 集成测试校验全字段、三组 basis 与免责声明。
6. 零采购/零报工订单返回 0，不出现 `NaN`。
7. 非管理员 403；不存在的订单 404。

### 浏览器证据（A22）

- 通过 `tests/reports/evidence/a22-setup.mjs` 走真实业务流：下单 100×¥12.50、采购 120×¥2.10、到货 120、生产任务 100×¥1.20、报工 100、质检 100 合格并 PASS、包装 100、触发送货、发货 100，订单完成。
- 订单：`ORD-20261111-0001`（`b1710bde-e4eb-44bb-a294-7f3259b3853f`）。
- 脚本 `tests/reports/evidence/a22-browser.mjs` 用管理员 Cookie + 无头 Edge 打开订单详情；`A22-browser.json` 为 `status: PASS`，9 项全过：

| 检查 | 期望 | 结果 |
| --- | --- | --- |
| API 毛利 | 87800 分 | 通过 |
| API 毛利率 | 70.24% | 通过 |
| 页面利润区块 | 可见 | 通过 |
| 销售额 | ¥1,250.00 | 通过 |
| 采购成本 | ¥252.00 | 通过 |
| 生产成本 | ¥120.00 | 通过 |
| 订单毛利 | ¥878.00 | 通过 |
| 毛利率 | 70.24% | 通过 |
| 免责声明 | 含“不等同于最终财务利润” | 通过 |

截图：`tests/reports/evidence/T26-order-profit.png`。

## 边界与限制

- 利润是订单口径的管理视图，不是财务报表；不处理税、运费、人工分摊、返工/报废或跨币种。
- 采购超订单量、报工少于订单量均按实际记录计入，不做数量对齐；这是 A22 明确要求的“实际采购/有效报工”口径。
- 不提供历史利润快照表；每次读取按当前业务记录计算，业务记录本身不可改（除状态推进），因此结果稳定。
- 若后续需要按会计期间锁定利润，应在 F 阶段新增结账快照，不在本阶段提前实现。
