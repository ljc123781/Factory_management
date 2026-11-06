# T15 采购单 API/页面与 A06 验收

日期：2026-11-06 ｜ 范围：R04（M 版一单一采购）｜ 证据：`backend/tests/integration/purchases.test.ts`、`tests/reports/evidence/T15-*.png`

## 交付物

### 数据模型

- `PurchaseOrder`：`purchaseNo` 唯一、`orderId` **唯一**（数据库级一单一采购）、供应商编码/名称/联系人/电话快照、`status`、备注、创建人。
- `PurchaseItem`：`orderItemId`、采购配件及编码/名称/规格/单位快照、正整数数量、非负整数分单价。
- 迁移 `20261106140234_t15_purchases` 创建两张表与枚举；`20261106141000_t15_purchase_checks` 增加数据库 CHECK：`quantity > 0`、`unitPriceCents >= 0`。两者均已应用 `factory_dev` 与 `factory_test`。
- 采购单号 `PO-YYYYMMDD-0001`，与订单号共用 `SequenceCounter`，按 `Asia/Shanghai` 自然日分配；分配与建单同一事务，回滚会回滚计数。

### API

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| POST | `/api/v1/orders/:orderId/purchase-orders` | 管理员创建采购单；M 版仅 1 条明细 |
| GET | `/api/v1/orders/:orderId/purchase-orders` | 按订单列采购单；无采购返回 `data: []` |
| GET | `/api/v1/purchase-orders/:id` | 采购详情、关联订单摘要与快照 |

关键校验：

- 订单必须存在且状态为 `PENDING_PURCHASE`/`PURCHASING`，否则 409 `ORDER_NOT_PURCHASABLE`。
- 订单已有采购单返回 409 `PURCHASE_ALREADY_EXISTS`，不会新增子项。
- 供应商/采购配件必须存在且在职，否则 400 `INVALID_SUPPLIER` / `INVALID_PART`。
- `orderItemId` 必须属于路径中的订单，否则 400 `ORDER_ITEM_NOT_IN_ORDER`；事务回滚后无部分采购单或子项。
- 创建成功在同一事务写 `purchase.create` 审计，并把订单推进到 `PURCHASING`。
- `operation-summary` 的 `purchased` 已来自采购单；`PURCHASING` 的 `allowedActions` 为空。

### 前端

- `/admin/orders/:orderId/purchase/new`：显示订单摘要，手选在职供应商与采购配件，数量默认订单量，单价按元输入，实时预览整数分总额；已有采购单时直接阻止重复创建。
- `/admin/purchase-orders/:id`：采购单号、关联订单、供应商快照、创建人、明细、总额、刷新。
- `/admin/orders/:id`：新增“采购”段，展示采购单链接、供应商与金额；无采购时提供“新建采购单”。

## 验证

- `pnpm --filter @factory/backend typecheck` 通过。
- `pnpm --filter @factory/backend exec vitest run --maxWorkers=1`：**14 文件 127 项全通过**，其中采购集成测试 10 项。
- `pnpm -C frontend build` 通过：3172 modules，`index-*.js 1,217.22 kB`（gzip 386.75 kB）。
- `.\scripts\verify.cmd`：PASS=11 FAIL=0 SKIP=1（仅 Vite dev 5173 代理 SKIP；验收使用生产预览 4173）。

### A06 浏览器验收

环境：生产预览 4173、API 3000、PostgreSQL 55432、无头 Edge 9230（1440×1100）。

脚本 `.tmp/t15-browser.mjs` 先用真实 API 创建夹具客户、成品、采购配件、供应商和两张订单，再走 UI：

1. 管理员登录。
2. 打开 `ORD-20261106-0003` 详情，确认“尚未创建采购单”。
3. 进入新建采购，手选供应商 `SUP-A06-128624` 与采购配件 `PRT-RM-128624`。
4. 输入 100 × ¥2.52，预览 `¥252.00`。
5. 提交，跳转 `PO-20261106-0001` 详情：关联订单正确，供应商/配件快照正确，总额 25200 分。
6. 订单详情显示采购单链接，状态变为“采购中”。
7. 刷新采购详情仍读回 ¥252.00。
8. 通过 API 修改供应商与配件名称后刷新，旧采购单仍显示建单时名称。
9. 用另一订单的 `orderItemId` 调创建接口，返回 400 `ORDER_ITEM_NOT_IN_ORDER`，该订单采购列表仍为空。
10. 再次打开原订单的新建采购页，显示“该订单已有采购单”，无法重复创建。

结果：**16/16 通过**，无未捕获页面异常。

截图：

- `tests/reports/evidence/T15-purchase-create.png`
- `tests/reports/evidence/T15-purchase-detail.png`
- `tests/reports/evidence/T15-order-with-purchase.png`

## 问题与处理

- `prisma generate` 曾报 `EPERM rename ... query_engine-windows.dll.node`：运行中的 API 进程锁定引擎 DLL；停止进程后重新生成。
- 编辑 `App.tsx` 时 Vite watcher 出现 `EIO Win32 32` 文件锁；停止 watcher、改完再启动服务。
- `pg_isready` 在本机沙箱下曾误报无响应，但 Prisma 与 API 实际可连接；数据库操作统一用完整权限执行。
- 浏览器脚本需等待 AntD Tabs 真正挂载、用 `mousedown` 打开 Select；否则会误判为“下拉为空”。
- 验证脚本在管道捕获输出时，14 个 Vitest worker 逐个启动 Prisma 引擎会偶发 `Can't reach database server`/`EACCES`；`backend/vitest.config.ts` 改为 `isolate: false` 复用单 worker，并在 `backend/tests/integration/helper.ts` 对本地 fetch 与 `resetDatabase` 增加有限重试。修复后 `verify.cmd` 的 backend tests 稳定通过。

## 已知限制

- M 版只支持每张订单一张采购单、每条采购单一个配件明细；多供应商/拆分采购属 F，不选做。
- 到货登记、部分到货、库存入库未实现；采购单停留在 `ORDERED`，属 T16–T17。
- 未提供独立采购单列表页；从订单详情进入，符合当前订单驱动的业务路径。
- 采购价仅对管理员可见；现场角色不暴露成本。

## 下一步

T16：到货登记（部分/全部）、幂等键、累计到货数量守卫、订单状态与 operation-summary 的 `arrived`。
