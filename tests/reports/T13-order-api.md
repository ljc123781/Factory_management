# T13 订单建单与读取 API

日期：2026-11-06 ｜ 需求：R03（M） / A04 ｜ 前置：T12 订单模型

## 交付

| 接口 | 行为 |
| --- | --- |
| `POST /api/v1/orders` | 管理员建单；校验客户/产品有效、M 版单产品、数量正整数、单价非负整数分、北京时间交期；事务内分配 `ORD-YYYYMMDD-0001`、写客户/产品快照与 `order.create` 审计 |
| `GET /api/v1/orders` | 管理员分页列表；`search` 匹配单号/客户编码/客户名称；`status` 过滤；固定按 `createdAt desc, id desc` |
| `GET /api/v1/orders/:id` | 完整订单、明细与创建人；不存在 404 |
| `GET /api/v1/orders/:id/operation-summary` | 订单状态、逐明细累计字段、`allowedActions`；当前只有订单模块，采购/生产累计为 0 |

所有订单接口要求登录且角色为 `ADMIN`：匿名 401 `UNAUTHENTICATED`，其他角色 403 `FORBIDDEN`。

## 校验与错误

- `items` 必须且只能 1 条；数量 `int > 0`，单价 `int >= 0`，超过安全范围的金额/数量拒绝。
- `dueDate` 必须是真实存在的北京自然日；`2026-02-31`、`2026-13-01` 等 400。
- 客户/产品被停用或不存在：400 `INVALID_CUSTOMER` / `INVALID_PART`。
- 请求体未知字段被拒绝（`.strict()`）；空 body、非法 UUID 均 400。
- 金额全程整数分：100 × 1250 = 125000；响应同时给 `lineAmountCents` 与 `totalAmountCents`。

## 测试证据

`backend/tests/integration/orders.test.ts` 9 项，真实 HTTP + `_test` 数据库：

1. 匿名列表 401。
2. QC 建单/列表 403。
3. 单产品建单 201：单号格式、状态 `PENDING_PURCHASE`、客户与产品快照、总额 125000、审计。
4. 数量 0/-1/1.5、单价 -1/1.5 全部 400，订单与明细计数为 0。
5. 不存在/已停用客户、无效日期（含 2 月 31 日）400，订单不增长。
6. 多明细 400（M 单产品）。
7. 5 个并发建单单号互不相同。
8. 列表两页合并无重复/遗漏、搜索命中、空结果 `data: []`。
9. 详情含 `createdBy`；操作摘要结构正确；未知 ID 404。

全量：13 文件 117 项通过；`pnpm -r typecheck` 通过。

## 设计说明与限制

- 列表与计数在 `prisma.$transaction` 中读取，保证分页 total 与当页数据同一快照。
- 单号分配在业务事务内执行；事务回滚会让计数回滚，可能出现空号但不会重号（已由 T12 并发测试覆盖）。
- 当前 `operation-summary` 的采购/生产/质检/包装/发货累计为占位 0，`allowedActions` 仅按订单状态给出 `CREATE_PURCHASE`；T22 集中状态机落地后替换为真实守卫，响应形状不变。
- 尚未实现订单页面与浏览器证据（T14）；列表暂不支持按交期排序或客户下拉筛选（M 不要求）。
- `order.create` 审计的 after 是序列化订单（含快照与金额），不含敏感凭据。
