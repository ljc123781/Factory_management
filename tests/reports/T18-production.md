# T18 生产下发与报工

日期：2026-11-07
范围：R07 生产（M）、A10；单价开关 R08。
依据：`00_执行方案_v1.md:202`、`05_验收场景清单.md:101-108`、`03_架构数据接口与安全规范.md` 权限表。

## 交付物

### 数据模型

- `ProductionOrder`：`orderItemId @unique` 保证一张订单明细只下发一次；保存部门、成品、来源配件快照，`quantity`、`processUnitPriceCents`、`unitPriceVisible`、`dueDate`、状态与创建人。
- `ProductionFeedback`：任务级反馈行，`SUM(quantity)` 计算完成量，不冗余累计字段。
- 状态：`PENDING → IN_PROGRESS → COMPLETED`；首次部分反馈转 `IN_PROGRESS`，满量转 `COMPLETED`。
- 迁移：`20261107050124_t18_production`、`20261107050300_t18_production_checks`（数量 > 0、工艺价 >= 0）；dev/test 均应用，共 12 个迁移。

### API

| 方法 | 路径 | 权限 | 说明 |
| --- | --- | --- | --- |
| POST | `/api/v1/orders/:orderId/production-orders` | ADMIN | 采购全部到货后下发；数量必须等于订单量 |
| GET | `/api/v1/orders/:orderId/production-orders` | ADMIN | 订单任务列表 |
| GET | `/api/v1/production-orders/:id` | ADMIN / 本部门 PRODUCTION | 任务详情；单价按 `unitPriceVisible` 裁剪 |
| GET | `/api/v1/tablet/production/my-tasks` | PRODUCTION | 本部门待开工/进行中任务 |
| GET | `/api/v1/tablet/production/order-history` | PRODUCTION | 本部门最近 50 条完工任务 |
| POST | `/api/v1/production-orders/:id/feedbacks` | 本部门 PRODUCTION | 幂等报工；累计守卫 |
| GET | `/api/v1/production-orders/:id/feedbacks` | ADMIN / 本部门 PRODUCTION | 反馈历史 |

关键错误码：`PRODUCTION_NOT_READY`、`PRODUCTION_ALREADY_EXISTS`、`PRODUCTION_QUANTITY_MISMATCH`、`INVALID_DEPARTMENT`、`INVALID_SOURCE_PART`、`PRODUCTION_FEEDBACK_EXCEEDS_TASK`、`PRODUCTION_ALREADY_COMPLETED`。

### 前端

- 管理员订单详情新增“生产”段：任务状态、部门、工艺、完成进度、来源配件与价格；符合条件时显示“下发生产”Modal。
- 现场 `/tablet/production`：本部门任务卡片、进度、工艺单价（开关关闭显示“不公开”）、报工 Modal。
- 报工使用 `Idempotency-Key` 与 5 秒超时；超时/网络中断显示“结果未知”，保留同一键重试，避免重复累计。

## 测试与证据

- 生产集成测试 `backend/tests/integration/production.test.ts`：10 项通过。
- 全量后端：16 文件 152 项通过；typecheck 通过。
- 前端 build：3172 modules，`index-*.js 1,253.97 kB`（gzip 396.87 kB）。
- A10 浏览器 12/12：详见 `tests/reports/A10.md`；订单 `ORD-20261107-0010`、任务 `7838ac9e-c407-4ad5-b3bd-c4dee6aee453`、100 件完工、工艺价 ¥1.20、PRO-B 403、超量 409。
- 数据库：反馈 1 行、审计 1 行、`COMPLETED`、累计 100。

## 设计决定

- 下发前要求采购全部到货：生产领料以到货为前提，避免“先生产后到料”的负库存语义。
- 数量必须等于订单明细数量：M 版不允许拆分批次；返工/分批留到 F。
- 报工在事务内锁任务行并再累计：与幂等键配合，保证并发/重试只落一行。
- 单价裁剪在序列化层做，不依赖前端隐藏；关闭开关时接口不返回价格字段。

## 已知限制

- 仅单任务/单部门，无返工、多人协作、工序拆分。
- 报工后不可撤销/更正；撤销与异常处理在 T22 统一设计。
- 生产任务完工不会自动推进订单到质检；订单状态推进在 T19 质检阶段接入。
- 通知模块未实现（T29）。
