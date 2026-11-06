# T14 订单页面与 A04 验收报告

日期：2026-11-06
范围：R03 / A04（建单、列表、详情、金额实时预览、提交后服务端刷新）

## 交付物

| 位置 | 内容 |
| --- | --- |
| `frontend/src/pages/admin/OrdersPage.tsx` | 订单列表：分页 10/20/50、300ms 搜索、状态筛选、刷新；展示单号/客户/交期/状态/明细数/金额/创建时间 |
| `frontend/src/pages/admin/OrderCreatePage.tsx` | 建单表单：客户、产品、数量、单价（元）、交期（默认北京时区 +7 天）、备注；右侧金额实时预览 |
| `frontend/src/pages/admin/OrderDetailPage.tsx` | 详情：订单号、状态、交期、客户快照、联系人/电话、创建人、备注、明细与总额 |
| `frontend/src/pages/admin/orders/types.ts` | 订单列表/明细类型 |
| `frontend/src/pages/admin/orders/shared.tsx` | 状态中文/颜色、日期时间（Asia/Shanghai） |
| `frontend/src/lib/money.ts` | 元字符串→整数分、整数分→千分位金额 |
| `frontend/src/App.tsx` | 新增 `/admin/orders/new`、`/admin/orders/:id` 子路由 |

## 关键实现

- 金额全程整数分：`parseYuanToCents` 正则只接受最多两位小数，预览与请求都用同一转换，不经过浮点。
- 预览：`Form.useWatch` 监听数量/单价，`quantity × unitPriceCents`，以 `data-testid="order-total"` 暴露给验收脚本。
- 提交体：`{ customerId, items: [{ partId, quantity, unitPriceCents }], dueDate, remark }`，与 T13 的单明细契约一致。
- 成功后 `invalidateQueries(['orders'])` 并跳详情，详情以服务端返回的快照/单号/总额为准。
- 下拉只取启用主数据：`/customers?pageSize=100`、`/parts?pageSize=100`（默认过滤已停用）。

## A04 浏览器证据

环境：生产构建 `pnpm -C frontend preview`（4173）+ 后端 3000 + PostgreSQL 55432 + Edge headless（CDP）。

脚本：`.tmp/t14-browser.mjs`。为消除主数据污染，脚本先经真实 API 创建本次客户/产品，再在浏览器中完成操作。

结果 10/10：

1. 管理员登录成功；
2. 客户/产品下拉可选；
3. 输入 100 件、单价 12.50，预览显示 `¥1,250.00`；
4. 提交后跳详情，服务端总额 `¥1,250.00`；
5. 详情含客户快照 `CUS-A04-*` / `A04客户*`；
6. 详情含产品快照 `PRT-A04-*` / 100 件；
7. 生成 `ORD-20261106-0002`；
8. 列表出现该订单；
9. 刷新详情仍为 `¥1,250.00`；
10. 独立登录会话调用 `GET /api/v1/orders/:id` 读回 `totalAmountCents=125000` 且单号一致。

### 补充：换浏览器读回

随后用**独立的 Edge 用户数据目录**（`.tmp/edge-t14-readback`，CDP 9228，无第一个浏览器的 Cookie/缓存）重新登录并打开同一订单，实测：

- 新浏览器会话登录成功；
- 直接访问 `/admin/orders/32731b12-a400-4562-af1e-cc98223d91fd` 显示订单 `ORD-20261106-0002`；
- 总额 `¥1,250.00`，客户快照 `A04客户080681`、产品 `A04产品080681 / 规格A / 100 件` 可见。

证据：`tests/reports/evidence/T14-order-readback.png`。脚本：`.tmp/t14-second-browser.mjs`。

截图：

- `tests/reports/evidence/T14-order-create.png`
- `tests/reports/evidence/T14-order-detail.png`
- `tests/reports/evidence/T14-order-list.png`
- `tests/reports/evidence/T14-order-readback.png`

A04 的“刷新/换浏览器读回”两项均已完成。

## 过程中修复的问题

1. **模块路径**：新页面在 `pages/admin/`，公共模块需 `../../components`、`../../lib`，初版误写 `../../../`。
2. **类型文件位置**：`types.ts`/`shared.tsx` 在 `pages/admin/orders/`，引用应为 `./orders/types`、`./orders/shared`。
3. **请求体**：初版把 `partId/quantity/unitPriceCents` 放在顶层，API 契约为 `items[]`，已修正。
4. **金额双小数**：`formatCents` 先用 `Intl.NumberFormat`（两位小数）格式化整数元，再拼 `.${fraction}`，得到 `¥1,250.00.00`；把整数元格式改为 0 位小数后正确。
5. **AntD 6 Divider**：`orientation="left"` 已不适用，改 `titlePlacement="start"`。
6. **预览进程代理 EACCES**：预览进程运行中偶发 `connect EACCES 127.0.0.1:3000`，重启 `pnpm -C frontend preview` 恢复；与之前无头浏览器/Prisma 的 EACCES 同属本机瞬时连接限制。验收脚本对“无法连接服务器”增加了重试。

## 验证命令

```powershell
pnpm -C frontend build
node .tmp\t14-browser.mjs
.\scripts\verify.cmd
```

## 已知限制

- 列表面向管理员；现场端订单视图在 T23。
- 建单只支持单产品明细（M 范围），多明细为 F。
- 订单状态当前固定为 `PENDING_PURCHASE`，状态推进在 T22。
- 金额预览未含税费/折扣（考核范围未要求）。
