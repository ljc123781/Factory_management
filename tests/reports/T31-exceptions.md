# T31 异常上报验收（R22 / A29）

日期：2026-11-12 ｜ 范围：R22 M；F 的分类、处理状态、处理人、预计时间、反馈、通知不做。

## 目标

现场人员可把问题关联到订单（生产人员还可关联本部门生产任务），管理员可查看；上报是观察记录，绝不改变订单数量、任务完成量或状态。A29 覆盖：PRO-A 上报、操作者/时间、跨部门拒绝、ADMIN 可见、完成量不变。

## 模型与迁移

`ExceptionReport` 保存订单、任务与上报人的名称/编号快照；`orderId` 必填，`productionOrderId` 可空。订单删除 Restrict，任务删除 SetNull，上报人 Restrict。

迁移：

- `20261112121959_t31_exception_reports`
- `20261112122030_t31_exception_checks`（`description` trim 后 5–1000 字的 CHECK）

dev/test 均 25 条迁移。

## 接口

| 方法 | 路径 | 权限 | 说明 |
| --- | --- | --- | --- |
| POST | `/api/v1/tablet/exceptions` | 现场四角色 | 创建；ADMIN 不可上报 |
| GET | `/api/v1/tablet/exceptions/options` | 现场四角色 | 可选订单；生产附本部门任务 |
| GET | `/api/v1/tablet/exceptions` | 现场/ADMIN | 现场只看自己，ADMIN 全部；分页/search |
| GET | `/api/v1/tablet/exceptions/:id` | 现场/ADMIN | 同样隔离；越权 404 |

校验与边界：

- 任务必须属于所选订单，否则 400 `EXCEPTION_TASK_ORDER_MISMATCH`。
- 只有 `PRODUCTION` 可带任务；部门不匹配或非生产角色 403 `EXCEPTION_TASK_FORBIDDEN`。
- 描述 trim 后 5–1000 字；不提供 PATCH/DELETE。
- 创建与 `AuditLog`（`exception.report`）同事务；不写订单、任务、库存、通知。

## 页面

- 管理端 `/admin/exceptions`：搜索、分页、上报人/任务/时间列、详情 Drawer；提示“只记录问题，不改变订单数量、状态或生产完成量”。
- 现场 `/tablet/exceptions`：订单下拉（生产自动带出本部门任务）、描述、提交、我的上报记录；平板导航新增“异常”，ADMIN 不显示该入口。
- 证据截图：`tests/reports/evidence/T31-exception-report.png`、`T31-exception-admin.png`、`T31-exception-admin-detail.png`。

## 自动化验证

- `backend/tests/integration/exceptions.test.ts` 6 项通过：本部门任务上报并核对快照/审计/完成量不变；跨部门、错订单、非生产角色拒绝且零写入；描述/订单/任务校验；现场隔离与 ADMIN 全量；其他现场角色订单级与写权限；options 仅本部门任务。
- 全量后端：29 文件 233 项通过。
- A29 浏览器：`tests/reports/evidence/a29-exceptions.mjs` 真实登录 PRO-A，创建 PROD-A/B 任务，选择本部门任务提交，直接 API 跨部门 403，ADMIN 打开详情；`A29-exceptions.json` **10/10 PASS**，订单 `ORD-20261112-0016`。

## 限制

- 本版本只记录异常，没有处理状态、处理人、预计完成时间、处理反馈与通知。
- M 版一单一任务，故上报最多关联一条生产任务；跨部门拒绝按账号部门判断。
- 上报不改变任务完成量，也不阻止后续报工；如现场需要停工，仍由管理人员按业务流程处理。
