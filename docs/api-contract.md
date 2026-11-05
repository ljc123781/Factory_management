# 接口合同

版本：v0.1（2026-11-05，T07 认证）
适用范围：当前已实现的 `/api/v1` 接口。后续任务按同一格式追加，未实现的接口不会提前写入。

## 通用约定

- Base URL：`/api/v1`；请求与响应均为 UTF-8 JSON。
- 每个响应带 `x-request-id`；错误体固定为：

```json
{
  "error": { "code": "ERROR_CODE", "message": "面向用户的中文说明", "details": null },
  "requestId": "uuid"
}
```

- `details` 仅在参数校验等场景出现；服务端错误不返回堆栈、SQL、文件路径。
- 认证：`factory_session` Cookie（HttpOnly、SameSite=Lax、Path=/）。浏览器同源请求自动携带；跨域必须 `credentials: 'include'` 且 Origin 在白名单内。
- 未登录：`401 UNAUTHENTICATED`；已登录但无权限：`403 FORBIDDEN`。
- 时间：ISO 8601 UTC 字符串；业务日期按 `Asia/Shanghai` 解释（金额与日期规则见后续文档）。

## 认证

### POST /api/v1/auth/login

请求：

```json
{ "email": "admin@factory.local", "password": "Factory123!" }
```

- `email`：trim、转小写，最长 254。
- `password`：1–1024 字符。

成功 `200`：

```json
{
  "user": {
    "id": "uuid",
    "email": "admin@factory.local",
    "name": "系统管理员",
    "role": "ADMIN",
    "department": null
  },
  "expiresAt": "2026-11-05T17:03:43.626Z"
}
```

同时下发 `Set-Cookie: factory_session=...; Max-Age=43200; Path=/; HttpOnly; SameSite=Lax`（生产环境加 `Secure`）。

失败：

| 状态 | code | 场景 |
| --- | --- | --- |
| 400 | `VALIDATION_ERROR` | 缺字段、邮箱格式错误 |
| 401 | `INVALID_CREDENTIALS` | 未知邮箱、密码错误、账号停用（统一文案，防枚举） |
| 403 | `ACCOUNT_MISCONFIGURED` | 密码正确，但角色与部门类别不匹配或部门停用 |

### POST /api/v1/auth/logout

无请求体。成功 `204`，撤销当前会话并清 Cookie；无会话或重复退出同样 `204`。

### GET /api/v1/auth/me

成功 `200`，结构与登录成功一致。每次请求实时读取账号状态、角色与部门，不使用 JWT 缓存。

失败 `401 UNAUTHENTICATED`（无 Cookie、过期、已撤销、账号停用、部门失配）；响应会清掉无效 Cookie。

## 授权约定

- 角色与部门检查全部在后端：`requireRole`、`requireDepartmentScope`、行级 `assertDepartmentAccess`，见 [permissions.md](permissions.md)。
- 已登录但角色/部门不符：`403 FORBIDDEN`；跨部门资源默认 403（不泄露是否存在）。
- 请求体或请求头里的 `actorId`、`role`、`x-role` 不参与鉴权；身份只来自 `factory_session`。
- 响应字段按显式 allowlist 投影，现场角色不会收到采购价、销售价、利润；生产任务的工艺价仅在任务开关开启时返回。
- 每个响应仍带 `x-request-id`，403/401 也使用统一错误体。

## 错误码索引（当前）

| code | 含义 |
| --- | --- |
| `VALIDATION_ERROR` | 请求参数不合法 |
| `INVALID_CREDENTIALS` | 登录凭据错误 |
| `ACCOUNT_MISCONFIGURED` | 账号角色/部门配置冲突 |
| `UNAUTHENTICATED` | 未登录或会话失效 |
| `FORBIDDEN` | 已登录但无权限（T08 起使用） |
| `NOT_FOUND` / `ROUTE_NOT_FOUND` | 资源或接口不存在 |
| `CONFLICT` 类 | 业务状态冲突（后续接口定义具体 code） |
| `INTERNAL_ERROR` | 未预期服务端错误 |
