# 功能状态表（R01–R27）

版本：v3.1 ｜ 更新：2026-11-12 ｜ 阶段：T01–T30（订单时间线、库存、利润、附件、导出、通知、看板）
说明：`未实现` 表示无可运行行为；`部分实现` 表示只有基础设施、尚不满足该条 M 的可观察验收；**不预填“已验收”**。F 全部未选做。

| 需求 | 层级 | 当前状态 | 实现位置 | 证据/限制 |
| --- | --- | --- | --- | --- |
| R01 身份 | M | 已实现（账号/会话/部门/员工模型、登录/登出/me、Cookie 会话、角色/部门守卫与字段投影、登录页与角色入口） | `backend/prisma/schema.prisma`、`backend/src/auth/`、`backend/src/routes/auth.ts`、`frontend/src/auth/`、`frontend/src/pages/LoginPage.tsx` | 真实认证与 401/403、前端角色路由、退出清缓存均可用；演示账号见 README |
| R02 基础数据 | M | 已实现（五类主数据 API + 管理页面；软停用、唯一冲突、审计、员工部门下拉） | `backend/src/routes/master-data.ts`、`frontend/src/pages/admin/MasterDataPage.tsx`、`frontend/src/pages/admin/master-data/MasterDataPanel.tsx`、`backend/tests/integration/master-data.test.ts` | 管理员可增查改停用客户/供应商/配件/部门/员工；已停用默认过滤且页面只读；无物理删除；A03 的订单快照/采购选择已在 T14/T15 覆盖 |
| R03 订单 | M | 已实现（模型/快照/并发展示号/整数分；建单/列表/详情/operation-summary/时间线 API；建单/列表/详情页面、时间线组件与 A04/A23 证据） | `backend/prisma/schema.prisma`、`backend/src/orders/order-number.ts`、`backend/src/routes/orders.ts`、`frontend/src/pages/admin/OrdersPage.tsx`、`frontend/src/pages/admin/OrderCreatePage.tsx`、`frontend/src/pages/admin/OrderDetailPage.tsx`、`frontend/src/pages/admin/orders/OrderTimeline.tsx` | 真实 HTTP 全量通过；浏览器 100×12.50 预览/提交均 1250.00，刷新与第二浏览器一致；operation-summary 全量累计与 allowedActions 由后端集中策略计算；A23 时间线 9 阶段/13 事件通过 |
| R04 采购 | M | 已实现（一单一采购、手选供应商/配件、价格快照、跨订单明细拒绝、采购页面与 A06 证据） | `backend/prisma/schema.prisma`、`backend/src/purchases/purchase-number.ts`、`backend/src/routes/purchases.ts`、`frontend/src/pages/admin/PurchaseCreatePage.tsx`、`frontend/src/pages/admin/PurchaseDetailPage.tsx` | 采购 100×2.52=252.00；真实 HTTP 10 项；跨订单 itemId 400 且无残留；到货后采购状态转 PARTIALLY_ARRIVED/ARRIVED |
| R05 到货 | M | 已实现（到货 API、累计守卫、幂等重放、物流写/管理员查、物流现场到货页、超时未知结果查询/同键重试、A07 证据） | `backend/src/routes/arrivals.ts`、`frontend/src/pages/tablet/LogisticsPage.tsx`、`backend/prisma/schema.prisma`、`backend/tests/integration/arrivals.test.ts`、`tests/reports/evidence/A07-browser.json` | 100 件到货累计 100；同键同体重试同 ID 且 DB 仅 1 行；超量 409；物流 201、PRO-A 403、0/-1 400；超时扣住响应后 UI 显示未知，查询/重试均回到同一条；截图 `tests/reports/evidence/T17-*.png` |
| R06 电镀 | M | 不适用（M 版不启用电镀；时间线固定 `NOT_APPLICABLE`，无电镀事件） | `backend/src/orders/timeline.ts`、`frontend/src/pages/admin/orders/OrderTimeline.tsx` | A23 已验证电镀阶段显示“不适用”，事件流 13 条中无任何电镀类型；F 电镀未选做 |
| R07 生产 | M | 已实现（管理员下发/订单详情入口、本部门任务、报工累计守卫、幂等与部门隔离；A10 证据） | `backend/prisma/schema.prisma`、`backend/src/routes/production.ts`、`backend/tests/integration/production.test.ts`、`frontend/src/pages/admin/OrderDetailPage.tsx`、`frontend/src/pages/tablet/ProductionPage.tsx`、`tests/reports/evidence/A10-browser.json` | 100 件任务由 PRO-A 报工 100 完工；超量/完工后再报 409；PRO-B 403；单价 1.20 可见；截图 `tests/reports/evidence/T18-*.png`；仅单任务/单部门，无返工/多人协作 |
| R08 单价开关 | M | 已实现（字段 allowlist + 任务级 `unitPriceVisible`；未授权时响应与页面均不出现工艺价） | `backend/src/auth/projection.ts`、`backend/src/routes/production.ts`、`frontend/src/pages/tablet/ProductionPage.tsx` | 任务关闭开关时生产端显示“不公开”；A10 开启开关显示 ¥1.20 |
| R09 质检 | M | 已实现（管理员下发、品控录入、合格+不合格=检验量、管理员 PASS、放行量供给包装、A12 证据） | `backend/prisma/schema.prisma`、`backend/src/routes/inspections.ts`、`backend/tests/integration/inspections.test.ts`、`frontend/src/pages/admin/OrderDetailPage.tsx`、`frontend/src/pages/tablet/QcPage.tsx`、`tests/reports/evidence/A12-browser.json` | 100 件录入 100 合格，`passed=0`；管理员 PASS 后 `passed=100`、订单 `QC_DONE`；重复 PASS 不累加；不合格/返工/报废明确拒绝；截图 `tests/reports/evidence/T19-*.png` |
| R10 包装 | M | 已实现（管理员下发、包装现场登记、累计不超过放行量、幂等重试、A14 证据） | `backend/prisma/schema.prisma`、`backend/src/routes/packings.ts`、`backend/tests/integration/packings.test.ts`、`frontend/src/pages/admin/OrderDetailPage.tsx`、`frontend/src/pages/tablet/PackingPage.tsx`、`tests/reports/evidence/A14-browser.json` | 包装 100 后 `packed=100/remaining=0`；再包 1 件 409 `PACKING_EXCEEDS_PASSED`；未放行质检不增加可包装量；截图 `tests/reports/evidence/T20-*.png` |
| R11 发货 | M | 已实现（管理员触发、物流登记、可发量取双层剩余、足量自动完成、幂等重试、A15 证据） | `backend/prisma/schema.prisma`、`backend/src/routes/shipments.ts`、`backend/tests/integration/shipments.test.ts`、`frontend/src/pages/admin/OrderDetailPage.tsx`、`frontend/src/pages/tablet/ShippingPage.tsx`、`tests/reports/evidence/A15-browser.json` | 发货 100 后订单 `COMPLETED`；同键重放同 ID；完成后新键 409；截图 `tests/reports/evidence/T21-*.png` |
| R12 撤销 | M | 已实现（M 仅要求明确拒绝：无撤销/删除入口，通用 `PATCH status` 返回 409，不物理删除记录） | `backend/src/routes/orders.ts`、`backend/src/orders/state.ts`、`tests/reports/A23.md` | 管理员直接 PATCH 状态返回 `409 STATUS_CHANGE_NOT_ALLOWED`，订单状态不变；F 安全撤销未选做 |
| R13 配件库存 | M | 已实现（管理员手工增减、非负、流水、幂等、并发条件更新、搜索与页面） | `backend/src/routes/inventory.ts`、`backend/prisma/schema.prisma`、`frontend/src/pages/admin/InventoryPage.tsx`、`backend/tests/integration/inventory.test.ts` | 8 项后端测试通过；A18 浏览器 14 项通过；库存不随到货/生产/包装/发货自动变化（M 口径） |
| R14 成品库存 | M | 已实现（按 productKey 建账、名称/规格快照、可选来源订单、流水与页面） | `backend/src/routes/inventory.ts`、`backend/prisma/schema.prisma`、`frontend/src/pages/admin/InventoryPage.tsx`、`backend/tests/integration/inventory.test.ts` | 并发首建仅一身份、数量 2、两流水；幂等/并发由 T25 reliability 套件覆盖；不自动随发货扣减（M 口径） |
| R15 利润 | M | 已实现（订单/采购/生产快照聚合、整数分、零销售与负毛利边界、管理员利润卡片与 A22 证据） | `backend/src/orders/profit.ts`、`backend/src/routes/orders.ts`、`frontend/src/pages/admin/OrderDetailPage.tsx`、`backend/tests/unit/profit.test.ts`、`backend/tests/integration/profit.test.ts`、`tests/reports/evidence/A22-browser.json` | 7 项后端测试；A22 销售 1250−采购 252−生产 120=878、毛利率 70.24%；采购 120 件/报工 100 件按实际数量计入；负毛利不归零、零销售毛利率 0；不写库存/会计凭证 |
| R16 时间线与状态 | M | 已实现（13 类后端事件、操作者/资源/时间、集中状态守卫、九阶段投影、A23 证据） | `backend/src/orders/state.ts`、`backend/src/orders/events.ts`、`backend/src/orders/timeline.ts`、`backend/src/routes/orders.ts`、`frontend/src/pages/admin/orders/OrderTimeline.tsx`、`tests/reports/evidence/A23-browser.json` | 全流程 13 事件顺序/资源/操作者/时间通过；九阶段与电镀 N/A 通过；PATCH 409、非管理员 403；前端标签改名不改变投影；F 混合批次未选做 |
| R17 附件 | M | 已实现（订单级单文件存档；PDF/PNG/JPG/JPEG/XLSX ≤5MiB；扩展名+MIME+Magic bytes 校验；UUID 存储键与防穿越；管理员上传/列表/下载/软删除；A24 证据） | `backend/src/routes/attachments.ts`、`backend/prisma/schema.prisma`、`frontend/src/pages/admin/orders/OrderAttachments.tsx`、`tests/reports/evidence/A24-browser.json` | A24 11 项通过：上传/刷新/下载字节/中文名/伪装拒绝/软删除/现场角色 403；集成测试 7 项覆盖跨订单 404、超限 413、路径穿越、审计 |
| R18 导入 | M | 不提供（M 允许） | — | 用受控页面维护基础数据；A25 不执行 |
| R19 导出 | M | 已实现（管理员订单列表 xlsx 导出；复用 search/status 快照；金额/行数与列表一致；空结果仅表头；A26 证据） | `backend/src/routes/exports.ts`、`frontend/src/pages/admin/OrdersPage.tsx`、`backend/tests/integration/export.test.ts`、`tests/reports/evidence/A26-export.json` | 33 张订单/¥40,125.00 与列表一致；已完成筛选 6 行；空搜索仅表头；现场角色 403、匿名 401；6 项集成测试通过 |
| R20 通知 | M | 已实现（13 类订单事件同事务生成管理员通知；按接收人隔离、未读计数、幂等标记已读；A27 证据） | `backend/src/notifications/`、`backend/src/routes/notifications.ts`、`backend/prisma/schema.prisma`、`frontend/src/pages/admin/NotificationsPage.tsx`、`tests/reports/evidence/A27-notifications.json` | A27 13 项通过：新订单全流程 13 条、到货重放不新增、UI 未读 13→12、API 列表/未读一致、现场 403；集成测试 4 项覆盖唯一性/幂等/跨接收人 |
| R21 看板 | M | 已实现（订单状态八态计数、生产任务/报工进度、订单毛利汇总与逐单明细；全部由真实业务表实时聚合；无工时产能） | `backend/src/routes/dashboard.ts`、`frontend/src/pages/admin/DashboardPage.tsx`、`backend/tests/integration/dashboard.test.ts`、`tests/reports/evidence/A28-dashboard.json` | A28 12 项通过：34 张订单八态计数之和/分状态均与列表一致；毛利 ¥31,283.00 与逐单利润核对；生产 2100 下发/1900 报工=90.48%，明确不计算每小时产能；状态卡下钻得到 7 张已完成；现场 403/匿名 401；空数据 0/空数组由集成测试覆盖 |
| R22 异常 | M | 未实现 | — | T31 |
| R23 审计 | M | 未实现 | — | T32 |
| R24 重试与弱网 | M | 部分实现（到货登记超时/中断后显示结果未知，保留幂等键并支持查询/同键重试；其他写接口尚未统一接入） | `frontend/src/lib/api.ts`、`frontend/src/pages/tablet/LogisticsPage.tsx`、`backend/src/routes/arrivals.ts` | A07 已覆盖到货场景；全站级弱网重试与提示待 T22/T25 |
| R25 可靠性 | M | 已实现（配置校验、统一错误、幂等执行器、审计、金额工具、真实 DB 事务；T25 增加 20 轮并发扣减/首建、同键并发、A32 故障注入套件） | `backend/src/common/idempotency.ts`、`audit.ts`、`backend/tests/integration/reliability.test.ts`、`inventory.test.ts` | T25 22 文件 198 项通过；A19/A20/A32 已覆盖 |
| R26 环境交付 | M | 部分实现（干净安装、真实 DB、迁移已通） | `scripts/install-db.ps1`、`scripts/verify.ps1` | 备份恢复未做（T33）；A33/A34 未执行 |
| R27 AI 与文档 | M | 部分实现（README/AGENTS/CONSTRAINTS/plan/todo/报告） | 根目录与 `tests/reports/` | PRD、接口/数据/权限/状态文档、完整测试记录未齐（T35） |

## F 状态

全部 F 能力：**未选做**（按 27 天版计划）。不执行 A05/A08/A09/A11/A13/A16/A17/A21/A25 的 F 步骤；不得在演示中声称已实现。

## 更新规则

每完成一个 T 任务，先更新本表对应行与证据路径，再提交。状态只能按“代码 + 测试/可复现步骤 + 报告”实际结果填写。
