# T06 记录：身份数据模型

- 日期：2026-11-05（Asia/Shanghai）
- 范围：AdminUser / Session / Department / Employee 模型、迁移、索引、合成种子、密码哈希
- 结论：**通过**。迁移已应用到 dev/test；后端 6 个测试文件 41 项全部通过；typecheck 通过。

## 1. 模型与约束

| 表 | 关键字段 | 唯一/索引 | 外键行为 |
| --- | --- | --- | --- |
| `Department` | code、name、category、active | `code` 唯一；`(category, active)` 索引 | — |
| `Employee` | employeeNo、name、phone、departmentId、active | `employeeNo` 唯一；`(departmentId, active)`、`name` 索引 | 部门 `RESTRICT` |
| `AdminUser` | email、passwordHash、name、role、active、departmentId? | `email` 唯一；`(role, active)`、`departmentId` 索引 | 部门 `RESTRICT` |
| `Session` | tokenHash、userId、expiresAt、revokedAt、lastSeenAt、ip、userAgent | `tokenHash` 唯一；`(userId, expiresAt)`、`expiresAt` 索引 | 用户 `CASCADE` |

枚举：

- `Role`：`ADMIN`、`LOGISTICS`、`PRODUCTION`、`QC`、`PACKAGING`
- `DepartmentCategory`：`PRODUCTION`、`LOGISTICS`、`QC`、`PACKAGING`

设计取舍：

- 五类角色共用一张 `AdminUser` 表，角色每请求从数据库读取（T07 实现），便于停用/改权即时生效。
- 现场账号可选关联部门（`departmentId`）；生产/品控/包装/物流账号必须在服务层校验“角色与部门类别一致”，该跨表规则由 T08 的授权层落实，数据库只保证引用存在。
- 员工是业务主数据（派工、反馈的操作人），不等同于登录账号；二者通过部门关联，未做一对一绑定，避免“账号停用导致历史员工不可见”。
- 会话只保存 token 的 SHA-256 哈希（T07 写入），字段预留 `revokedAt` 支持撤销；删除用户级联删除会话，历史审计仍以 actorId 文本保留。
- 演示账号使用 scrypt（N=16384, r=8, p=1，64 字节输出，16 字节随机盐），格式 `scrypt$N$r$p$salt$hash` 自带参数，便于以后提高成本。

## 2. 迁移

`backend/prisma/migrations/20261105043735_t06_identity/migration.sql`，已应用：

```powershell
# dev（migrate dev 自动应用并生成客户端）
node --env-file=../.env ./node_modules/prisma/build/index.js migrate dev --name t06_identity

# test（显式覆盖 URL）
$env:DATABASE_URL='postgresql://postgres@127.0.0.1:55432/factory_test?schema=public'
node --env-file=../.env ./node_modules/prisma/build/index.js migrate deploy
```

`_prisma_migrations` 中两个库均有 `20261105043735_t06_identity`。

## 3. 种子数据

`backend/src/auth/seed.ts`（逻辑）与 `backend/prisma/seed.ts`（CLI）：

```powershell
pnpm --filter @factory/backend db:seed
# 重置已有账号密码
pnpm --filter @factory/backend db:seed -- --reset-passwords
```

- 5 个部门：`PROD-A`、`PROD-B`（生产）、`LOG`、`QC`、`PACK`
- 6 名员工：生产一部 2 名、生产二部 1 名、物流/品控/包装各 1 名
- 6 个账号：管理员、物流、生产 A、生产 B、品控、包装，默认密码 `Factory123!`（README 已列）
- 默认不覆盖已有密码；`--reset-passwords` 或 `SEED_PASSWORD` 可显式重置
- 拒绝在 `NODE_ENV=test` 下误跑，除非 `SEED_ALLOW_TEST=1`

实测输出：

```text
[seed] postgresql://***@127.0.0.1:55432/factory_dev?schema=public -> 5 departments, 6 employees, 6 users
[seed] existing passwords were preserved; use --reset-passwords to reset them.
```

库内核对：

```text
    role    | count        code  |  category  | employees
------------+-------      --------+------------+-----------
 ADMIN      |     1        LOG    | LOGISTICS  |         1
 LOGISTICS  |     1        PACK   | PACKAGING  |         1
 PRODUCTION |     2        PROD-A | PRODUCTION |         2
 QC         |     1        PROD-B | PRODUCTION |         1
 PACKAGING  |     1        QC     | QC         |         1
```

## 4. 密码模块

`backend/src/auth/password.ts`：

- `hashPassword(password)`：随机盐 + scrypt，返回自带参数的自描述字符串，不包含明文。
- `verifyPassword(password, stored)`：解析参数并用 `timingSafeEqual`；格式错误、参数越界、盐/哈希过短一律返回 `false`，不抛异常，便于登录统一失败文案。
- 输入长度上限 1024 字节，空密码拒绝哈希。

## 5. 测试

```text
Test Files  6 passed (6)
Tests       41 passed (41)
```

新增覆盖：

- `tests/unit/password.test.ts`（5 项）：格式、明文字段不存在、正确/错误密码、随机盐、畸形哈希、空/超长输入。
- `tests/integration/identity.test.ts`（8 项）：种子数量与角色/部门映射、可重复执行、默认保留密码、显式重置；邮箱/员工编号/tokenHash 唯一约束；有员工的部门删除被外键拒绝；删除账号级联删除会话。

## 6. 遗留与下一步

- 角色与部门类别的一致性目前只靠种子保证，T08 必须在登录/授权时校验并拒绝不一致账号。
- 登录接口、会话 token 生成与 Cookie 在 T07；本任务不暴露任何认证路由。
- 演示密码仅用于本机合成数据；任何部署都必须通过环境变量覆盖。
