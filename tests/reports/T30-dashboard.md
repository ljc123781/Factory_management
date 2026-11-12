# T30 看板统计与 A28 验收

日期：2026-11-12
范围：R21 M（订单状态数量、简单生产进度、订单利润汇总）；F 的负责人/日期筛选、详细工艺进度、成本/发货/库存指标未选做。

## 1. 实现

| 端点 | 说明 |
| --- | --- |
| `GET /api/v1/dashboard/order-stats` | 八种状态全部返回（含 0），`totalOrders` 等于八项之和，`scope=ALL_ORDERS` |
| `GET /api/v1/dashboard/production-progress` | 任务数/状态计数、下发数量、已报工数量、进度基点/百分比，明确不计算每小时产能 |
| `GET /api/v1/dashboard/profit-stats` | 逐订单复用 R15 利润口径，再汇总三项成本、毛利与毛利率；`byOrder` 供逐单核对 |

- 三端点均只读、仅 `ADMIN`；未新增统计表，全部实时聚合 `Order/OrderItem/PurchaseOrder/PurchaseItem/ProductionOrder/ProductionFeedback`。
- 订单利润：销售额为订单行 `quantity × unitPriceCents`，采购成本为采购行 `quantity × unitPriceCents`，生产成本为有效报工 `quantity × processUnitPriceCents`；总额由逐单金额相加后重算毛利率，避免“平均百分比的百分比”。
- 生产进度：`round(已报工 / 下发 × 10000)` 基点，上限 100%；没有工时时长字段，不生成“件/小时”等虚构效率。
- 前端 `DashboardPage.tsx` 替换健康检查占位：KPI、八态卡片（点击跳订单列表并带 `status`）、生产进度条、利润汇总、逐单毛利表；空数据显示 0 和“暂无订单数据”。
- `OrdersPage.tsx` 从 URL 读取 `status/search` 初始值，支持看板状态卡下钻。

## 2. 集成测试

`backend/tests/integration/dashboard.test.ts` 5 项：

1. 空库：三端点均返回 0/空数组，八态均 0，不含样例。
2. 八态各一张订单：计数和/逐状态均与 `/orders?status=...` 的 `pagination.total` 一致。
3. 生产任务 100/40/10，报工 60/40/0：任务 3、下发 150、报工 100、进度 66.67%。
4. 完整订单（销售 1250、采购 252、生产 120、毛利 878）+ 无成本订单（销售 400）：合计销售 1650、毛利 1278、毛利率 77.45%，逐单与 `/orders/:id/profit` 一致。
5. 三端点匿名 401、物流 403、管理员 200。

## 3. A28 浏览器证据

脚本：`tests/reports/evidence/a28-browser.mjs`；结果：`A28-dashboard.json`（12/12 PASS）；截图：`T30-dashboard.png`、`T30-dashboard-drilldown.png`。

| # | 检查 | 结果 |
| --- | --- | --- |
| 1 | 八态卡片齐全 | PASS |
| 2 | 八态计数之和 = 订单列表总数（34） | PASS |
| 3 | 每个状态计数 = 同状态列表总数 | PASS |
| 4 | 页面 KPI/卡片数值 = API | PASS |
| 5 | `byOrder` 三项成本/毛利之和 = 汇总 | PASS |
| 6 | 抽样逐单毛利与 `/orders/:id/profit` 一致 | PASS |
| 7 | 页面毛利合计（¥31,283.00）与 API 一致 | PASS |
| 8 | 逐单毛利表可见 | PASS |
| 9 | 生产进度与下发/报工数量自洽（2100 → 1900，90.48%） | PASS |
| 10 | 无“件/小时”等虚构产能；显示“不计算每小时产能” | PASS |
| 11 | 现场角色 403、匿名 401 | PASS |
| 12 | 点击“已完成”下钻：URL `status=COMPLETED`、7 行、全部已完成、分页“共 7 张订单” | PASS |

空数据 UI 的 0/空数组由集成测试第 1 项覆盖；开发库已有 34 张真实订单，因此浏览器证据不另造空库，避免为了截图清空业务数据。

## 4. 限制

- M 版固定全部订单，无负责人/日期筛选；页面文案明确“不包含负责人、日期筛选或工时产能”。
- 利润是订单快照口径，不等于财务利润；页面保留免责声明。
- 看板不写审计、不扣库存、不生成通知，纯只读。
