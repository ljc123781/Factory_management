# T32 审计接入与 A30 验收

日期：2026-11-13 ｜ 需求：R23 M ｜ 证据：`tests/reports/evidence/A30-audit.json`

## 目标与范围

- 关键写操作记录操作者、资源、时间、`requestId` 与结果；业务时间线与安全审计分离。
- 成功审计与业务写入同事务；失败写操作也必须留下记录，不能因业务回滚而消失。
- 密码、token、Cookie、连接串等秘密不得进入审计。
- 普通角色不能修改或删除已记录审计，直接请求接口也不能绕过。

F 项（管理员审计检索/筛选、前后变化增强查询）未选做；本版本不提供审计查询 API 或页面，验收通过数据库检查审计行。

## 实现

| 位置 | 内容 |
| --- | --- |
| `backend/src/common/audit.ts` | `writeAudit()` 只追加；`redact()` 递归遮蔽敏感键、限制深度/数组/字符串长度 |
| `backend/src/app.ts` | `genReqId` 接受 `x-request-id`（≤128）否则 UUID；全局 `onError` 对 POST/PUT/PATCH/DELETE 写 `FAILURE` 审计 |
| 各业务路由 | 成功写操作同事务写具体资源审计（`customer.create`、`arrival.create`、`order.complete` 等） |
| `backend/src/routes/notifications.ts` | 标记已读写 `notification.read`；已读重复调用不重复写 |

失败审计字段固定：`action=<method>.failed`、`resourceType=HttpRequest`、`resourceId=请求路径`、`result=FAILURE`，`metadata` 仅 `method/path/statusCode/errorCode`。请求体不落库，避免密码、令牌和业务内容进入审计。

没有 `GET/PATCH/PUT/DELETE /api/v1/audit-logs*` 路由；所有方法均返回 404 `ROUTE_NOT_FOUND`。

## 自动化测试

`backend/tests/integration/audit.test.ts` 4 项：

1. 成功建客户：审计 `requestId`、actor、resource、result、时间与 `after` 快照一致。
2. 失败建客户（请求体带 password/token）：400 后仍持久化 `FAILURE` 审计，无 before/after，body 秘密不落库。
3. 登录成功/失败：成功写 `auth.login`，失败写 `FAILURE`（`INVALID_CREDENTIALS`），全表不含明文密码或连接串。
4. 管理员与现场角色 PATCH/PUT/DELETE 审计端点均 404，审计总数不变、原行未被篡改。

`backend/tests/integration/notifications.test.ts` 增补：首次标记已读写 `notification.read` 审计，重复标记不再写。

## A30 证据（26/26）

脚本 `tests/reports/evidence/a30-audit.mjs` 通过真实 HTTP + PostgreSQL 检查：

- 成功写：响应回写 `x-request-id`；审计 action/resource/actor/result/时间与请求一致。
- 失败写：400 `VALIDATION_ERROR` 仍生成 `FAILURE` 审计，`before/after=null`，metadata 含 method/path/status。
- 失败登录：401 `INVALID_CREDENTIALS` 生成 `FAILURE` 审计，actor 为空。
- 脱敏：成功/失败/登录审计均不含明文密码、token、`postgresql://`。
- 不可改删：管理员对审计 PATCH/PUT/DELETE 均 404，操作前后审计总数不变。
- 结果文件：`A30-audit.json`，`status: PASS`。

## 限制

- 无审计检索 API/页面（F）；需要时由管理员直接查询数据库或后续迭代。
- 失败审计的资源为请求路径，不解析具体业务资源 ID；成功审计仍记录具体资源。
- 审计只追加，没有数据库触发器阻止 DBA 直接改库；应用层不暴露改删入口。

## 验证

- 全量后端 30 文件 237 项通过，耗时 128.75 秒。
- `verify.cmd`：PASS=11 FAIL=0 SKIP=1；跳过项仅为前端 dev server 未运行时的 Vite 代理检查。开发/测试库均为 25 条迁移。
- 前端构建与后端 typecheck 均通过；提交记录见最终交付说明。
