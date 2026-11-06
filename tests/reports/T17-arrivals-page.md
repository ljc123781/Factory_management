# T17 到货页面与未知结果恢复

## 完成内容

- 新增 `GET /api/v1/arrivals/pending`：返回未到齐采购明细，供物流现场页展示采购单、订单、客户、交期、供应商、配件、采购量、已到与剩余。
- 新增 `GET /api/v1/arrivals/by-key/:key`：按幂等键查询到货结果，支持 `COMPLETED 200`、`IN_PROGRESS 202`、不可见 `404 IDEMPOTENCY_NOT_FOUND`。
- 物流现场页 `/tablet/logistics` 由占位页替换为到货登记页：
  - 卡片式待收货列表，明确“已到/剩余”；
  - 到货 Modal，数量与备注校验；
  - 提交请求 5 秒超时，携带 `Idempotency-Key`；
  - 超时、网络中断、`IDEMPOTENCY_IN_PROGRESS` 统一进入“结果未知，请勿新建另一笔”，提供“查询结果”和“同键重试”；
  - 幂等键保存在 `sessionStorage`，刷新后可恢复未确认请求；
  - 成功后显示“到货登记成功”与累计数量。
- `frontend/src/lib/api.ts` 支持按请求覆盖超时，并区分 `NETWORK_TIMEOUT` 与普通网络失败。

## 测试

- `backend/tests/integration/arrivals.test.ts` 增至 15 项，新增：
  - pending：匿名 401、QC 403、初始剩余 100、部分到货 40 后剩余 60、满量后移除、管理员 200；
  - by-key：COMPLETED 返回原到货 ID/201、QC 403、未知键 404、IN_PROGRESS 202。
- 全量 `pnpm --filter @factory/backend test`：15 文件 139 项通过；typecheck 通过。
- 前端构建：3172 modules，`index-*.js 1,228.46 kB`（gzip 390.11 kB）。

## A07 浏览器验收

脚本 `.tmp/t17-a07.mjs`，机器结果 `tests/reports/evidence/A07-browser.json`，详细记录见 `tests/reports/A07.md`。

| 检查 | 结果 |
| --- | --- |
| 物流登录进入 `/tablet/logistics` | 通过 |
| 待收货列表显示两张采购单 | 通过 |
| CDP 扣住响应 6.5s，页面显示“结果未知，请勿新建另一笔” | 通过 |
| 第一单“查询结果”回到已成功记录 | 通过，DB 1 行 |
| 第二单“同键重试”成功 | 通过，DB 1 行 |
| PRO-A 调用到货接口 | 403 `FORBIDDEN` |
| 完成后两单离开待收货队列 | 通过 |

截图：

- `tests/reports/evidence/T17-arrival-pending.png`
- `tests/reports/evidence/T17-arrival-unknown.png`
- `tests/reports/evidence/T17-arrival-success.png`

## 验证

`.\scripts\verify.cmd`：`SUMMARY PASS=11 FAIL=0 SKIP=1`（仅 Vite dev 5173 代理 SKIP）；dev/test 各 10 条迁移；backend typecheck、139 项测试、frontend build、health/ready 均通过。

## 限制

- 到货只做正向登记，不做到货撤销或红冲。
- 通知与异常中心尚未接入（T29/T31）。
- 超时恢复目前只在到货页实现，其他写页面尚未统一接入（R24 全站化待 T22/T25）。
- 部分到货能力保留，M 场景仍以一次到齐为主。
