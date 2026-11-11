# T28：订单列表 xlsx 导出（R19 / A26）

日期：2026-11-11 ｜ 角色：管理员 ｜ 需求：R19 导出（M）

## 范围

- 订单列表按当前 `search` / `status` 导出全部匹配行，不受页面分页影响。
- 文件由服务端读取数据库后生成；空结果只保留表头，不混入样例数据。
- 仅管理员可导出；现场角色直接请求导出 URL 返回 403，匿名返回 401。
- 不新增数据表、不修改库存、不写业务事件；导出是只读快照。

## 实现

- `backend/src/routes/exports.ts`
  - `GET /api/v1/exports/:type`，当前仅 `orders`。
  - 过滤条件与 `GET /api/v1/orders` 保持一致：订单号/客户编码/客户名称模糊搜索，八态状态筛选。
  - `prisma.order.findMany` 一次读取全部匹配订单（含明细快照）。
  - ExcelJS 生成 `订单列表` 工作表：表头冻结、自动筛选、列宽固定。
  - 金额：订单金额与单价按元写入数值单元格，格式 `#,##0.00`；数量 `#,##0`；状态输出中文标签；日期按 Asia/Shanghai。
  - 响应：xlsx MIME、`Content-Disposition: attachment; filename="orders-YYYYMMDD-HHmmss.xlsx"`、`Cache-Control: private, no-store`、`X-Content-Type-Options: nosniff`。
  - 未知类型 404 `NOT_FOUND`。
- 前端 `frontend/src/pages/admin/OrdersPage.tsx`
  - 新增“导出 xlsx”按钮，链接只带当前搜索/状态，不带 `page/pageSize`。
  - 浏览器直接使用同源 HttpOnly Cookie 下载。
- 测试 `backend/tests/integration/export.test.ts`（6 项）
  1. 合法 xlsx、响应头、表头、单行字段/金额。
  2. 导出与列表的行数与金额合计一致。
  3. 状态过滤不泄漏其他状态订单。
  4. 空结果仅表头。
  5. 未知导出类型 404。
  6. 现场角色 403、匿名 401。

## A26 证据

脚本：`tests/reports/evidence/a26-export.mjs`；结果：`A26-export.json`（`status: PASS`，13 项检查）。

| 检查 | 结果 |
| --- | --- |
| 文件为 xlsx 且非空 | PASS |
| `Content-Disposition` 文件名格式 | PASS（`orders-20261111-204524.xlsx`） |
| `Cache-Control: private, no-store` | PASS |
| 12 列表头完全一致 | PASS |
| 导出行数与列表总数一致 | PASS（33 / 33） |
| 导出金额与列表合计一致 | PASS（¥40,125.00 = 4,012,500 分） |
| 订单号与单笔金额逐行匹配 | PASS |
| 状态筛选“已完成” | PASS（6 行，6 个“已完成”） |
| 空搜索仅表头 | PASS（rowCount=1） |
| 空结果无样例 | PASS |
| 现场角色直接访问导出 URL | 403 |
| 匿名访问 | 401 |

读取当天 dev 库共 33 张订单；导出文件与列表读取为同一时刻快照。A26 不依赖固定订单号，后续数据增加时仍可重跑。

## 验证

- `pnpm --filter @factory/backend exec vitest run tests/integration/export.test.ts`：6/6。
- `pnpm -r typecheck`：通过。
- `pnpm -C frontend build`：通过（3175 modules，1,384.44 kB，gzip 431.85 kB）。
- 全量后端回归：26 文件 218 项通过。
- `.\scripts\verify.cmd`：PASS=11 FAIL=0 SKIP=1（Vite dev proxy 未启动）。
- 文档：`api-contract.md` v1.1、`data-dictionary.md` v1.1、`feature-status.md` v2.9。

## 限制

- M 版只导出订单列表一种类型，不提供导入、异步任务或导出历史。
- 一次性读取全部匹配行并生成内存工作簿；当前考核数据量（数十至数百行）足够。超大结果集若未来需要，应改为流式写出与上限控制。
- 空结果只保留表头，不增加“无数据”文案行；这是任务允许的“带标题空表”。
- 多明细订单在 M 版不会出现；导出对异常多明细按合计行处理，不展开为多行。
