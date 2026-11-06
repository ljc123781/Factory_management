# T16 到货 API、幂等与累计守卫

日期：2026-11-06 ｜ 角色：LOGISTICS 写入，ADMIN/LOGISTICS 查询 ｜ 需求：R05、R25

## 交付

| 项 | 内容 |
| --- | --- |
| 模型 | `Arrival`：采购明细、正整数数量、到货时间、备注、创建人；FK `Restrict` 保留历史 |
| 迁移 | `20261106142708_t16_arrivals`、`20261106143000_t16_arrival_checks`（dev/test 均已应用，共 10 个迁移） |
| 写接口 | `POST /api/v1/purchase-items/:purchaseItemId/arrivals`，`Idempotency-Key` 必填 |
| 读接口 | `GET /api/v1/purchase-items/:purchaseItemId/arrivals` |
| 累计守卫 | 事务内 `SELECT ... FOR UPDATE` 锁采购明细，`SUM(arrivals.quantity)` 不得超过采购量 |
| 幂等 | 复用 `runIdempotent`：同键同体重放原响应与记录 ID；同键异体 409；并发同键只落一行 |
| 状态 | 采购单 `ORDERED → PARTIALLY_ARRIVED → ARRIVED`；订单保持 `PURCHASING`，生产下发在 T18 |
| 汇总 | operation-summary 的 `arrived` 来自到货表；未到齐时 `allowedActions=['RECEIVE_PURCHASE']` |

## 自动化测试

`pnpm --filter @factory/backend test`：**15 文件 139 项全部通过**，其中到货 12 项：

- 401 匿名、403 管理员/品控、400 缺幂等键
- 全量到货：201、累计 100、采购单 ARRIVED、审计 1 条
- 同键同体重放：同 ID、`Idempotency-Replayed: true`、DB 仅 1 行、审计仍 1 条
- 同键异体：409 `IDEMPOTENCY_KEY_REUSED`，不新增
- 并发同键 5 请求：同一 ID、DB 1 行
- 不同键争抢：60 + 60 只有一个成功，累计 60
- 超量 101：409 `ARRIVAL_EXCEEDS_PURCHASE`，details 含剩余 100
- 部分到货 40 + 60：状态 PARTIALLY_ARRIVED → ARRIVED，两行
- 满量后再到：409，不新增
- 0 / -1 / 1.5 / 字符串、非法时间：400
- 不存在的采购明细：404
- 历史查询：管理员/物流 200，品控 403，按时间返回两条

## A07 HTTP 证据

脚本：`.tmp/t16-a07.mjs`；原始响应：`tests/reports/evidence/A07-http.json`。

环境：API `http://127.0.0.1:3000`，DB `factory_dev`，采购 100 件，物流账号 `logistics@factory.local`。

| 步骤 | 请求 | 结果 |
| --- | --- | --- |
| 1 | LOG `POST /purchase-items/2760fd9b.../arrivals`，键 `A07-K-559380`，`{quantity:100}` | 201，Arrival `3e8d638c-0903-417d-9538-97263802d879`，累计 100 |
| 2 | 同键同体重试第一次 | 201，`idempotency-replayed: true`，同 ID，累计 100 |
| 3 | 同键同体重试第二次 | 201，`idempotency-replayed: true`，同 ID，累计 100 |
| 4 | PRO-A 同接口 | 403 `FORBIDDEN` |
| 5 | LOG `{quantity:0}` / `{quantity:-1}` | 400 `VALIDATION_ERROR` |
| 6 | ADMIN 查历史 | 200，`arrivedQuantity=100`，`arrivals.length=1` |

DB 核对（psql）：

```
arrivals | audits | idem_rows | purchase_status
---------+--------+-----------+----------------
       1 |      1 |         1 | ARRIVED
```

结论：到货只计一次；重复请求复用同一记录；越权与非法数量不写业务行。

## 已知限制

- 到货页面与“超时后结果未知、保留同键重试/查询”的交互在 T17 完成；当前只有 API 证据。
- 通知模块尚未实现（T29）。当前不产生业务通知，故不存在重复通知；幂等同时保证到货行与 `arrival.create` 审计只有一条。A07 的“业务通知不重复”将在通知模块落地后补验。
- M 版业务是一次有效到货；API 允许部分到货累计，属于为累计守卫与后续扩展保留的能力，界面上 T17 默认按剩余量一次到齐。

## 相关文档

- `docs/api-contract.md` 到货章节与错误码
- `docs/data-dictionary.md` Arrival 与迁移表
- `docs/feature-status.md` R05/R25
