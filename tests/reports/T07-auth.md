# T07 记录：登录 / 登出 / 当前身份

- 日期：2026-11-05（Asia/Shanghai）
- 范围：`POST /auth/login`、`POST /auth/logout`、`GET /auth/me`、Cookie 会话、每请求重新校验角色
- 结论：**通过**。后端 7 个测试文件 55 项全部通过；真实 HTTP 手工验证登录/查询/退出/失败路径均符合预期。

## 1. 接口

| 方法 | 路径 | 成功 | 失败 |
| --- | --- | --- | --- |
| POST | `/api/v1/auth/login` | 200 `{ user, expiresAt }` + `Set-Cookie` | 400 参数不合法；401 `INVALID_CREDENTIALS`；403 `ACCOUNT_MISCONFIGURED` |
| POST | `/api/v1/auth/logout` | 204，清 Cookie；无会话也 204 | — |
| GET | `/api/v1/auth/me` | 200 `{ user, expiresAt }` | 401 `UNAUTHENTICATED`（同时清掉无效 Cookie） |

`user` 固定为 `{ id, email, name, role, department: { id, code, name, category } | null }`，不包含 `passwordHash`。

## 2. 会话设计

- 登录成功生成 32 字节随机 token（base64url，约 43 字符），数据库只保存 `sha256(token)`，泄露数据库不能直接冒用会话。
- Cookie：`factory_session=<token>; HttpOnly; SameSite=Lax; Path=/; Max-Age=43200`；`Secure` 仅在 `NODE_ENV=production` 打开（本机 HTTP 演示不强制）。
- TTL 由 `SESSION_TTL_HOURS` 控制，默认 12 小时；登录时顺手删除该用户已过期会话。
- 每次请求按 token 哈希查 `Session`，并重新读取用户 `active`、`role` 和部门 `active/category`：
  - 账号停用、角色改变、部门停用、部门类别与角色不再匹配 → 下一次请求立即 401；
  - 不使用 JWT，避免“改权后旧 token 仍带旧角色”。
- `lastSeenAt` 最多每 5 分钟异步刷新一次；刷新失败不影响请求。
- 退出撤销 `revokedAt` 并清 Cookie；重复退出仍返回 204，不暴露会话是否存在。

## 3. 登录安全

- 未知邮箱也会对固定 dummy scrypt 哈希执行一次校验，避免响应时间暴露邮箱是否存在。
- 未知邮箱、错误密码、停用账号统一返回 `401 INVALID_CREDENTIALS`（“邮箱或密码不正确”）。
- 账号角色与部门类别不匹配（如 QC 账号挂到生产部）或部门已停用：密码正确后返回 `403 ACCOUNT_MISCONFIGURED`，不创建会话。
- 邮箱做 trim + 小写后查询；密码长度 1–1024，空密码直接 400。
- 登录/登出写 `AuditLog`（action `auth.login` / `auth.logout`，result `SUCCESS`），审计失败只记日志，不把已成功的登录变成 500。

## 4. 实测

```text
POST /api/v1/auth/login  -> 200
set-cookie: factory_session=...; Max-Age=43200; Path=/; Expires=...; HttpOnly; SameSite=Lax
{"user":{"email":"admin@factory.local","name":"系统管理员","role":"ADMIN","department":null},"expiresAt":"..."}

GET /api/v1/auth/me (带 Cookie) -> 200，返回同一身份
POST /api/v1/auth/logout -> 204
set-cookie: factory_session=; Max-Age=0; Path=/; Expires=Thu, 01 Jan 1970 00:00:00 GMT; HttpOnly; SameSite=Lax
GET /api/v1/auth/me (退出后) -> 401 {"error":{"code":"UNAUTHENTICATED","message":"请先登录"}}
POST /api/v1/auth/login (错误密码) -> 401 {"error":{"code":"INVALID_CREDENTIALS","message":"邮箱或密码不正确"}}
```

## 5. 自动化测试（`tests/integration/auth.test.ts`，14 项）

- 登录成功、Cookie 四个标志、响应无密码哈希
- 会话表只存 SHA-256，且与 Cookie 明文不同
- 错误密码 / 未知邮箱返回完全相同的 401；无 `Set-Cookie`
- 停用账号 401；角色/部门类别不匹配 403；停用部门 403
- 缺字段、非法邮箱 400
- `/me` 无 Cookie 401；有效 Cookie 200
- 每请求读库：改名后立即反映，停用后立即 401
- 过期会话 401、撤销会话 401
- 退出 204、Cookie 清空、`revokedAt` 落库、重复退出 204
- 登录/登出审计落库且不含密码

全量：

```text
Test Files  7 passed (7)
Tests       55 passed (55)
```

## 6. 遗留与下一步

- 未做登录失败限流/锁定；公网部署前应加 IP/账号维度限流（演示为本机，暂不引入依赖）。
- 未加独立 CSRF token，依赖 `SameSite=Lax` + JSON 请求；跨站表单无法携带会话。
- 未实现“记住我”“改密”“会话管理页”，按方案在时间不足时优先砍掉。
- T08 在本模块上增加 `requireRole`、对象级部门检查与字段裁剪；T09 接入登录页和角色跳转。
