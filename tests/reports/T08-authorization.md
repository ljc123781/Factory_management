# T08 记录：授权守卫与字段可见性

- 日期：2026-11-05（Asia/Shanghai）
- 范围：`requireRole`、部门对象级检查、字段 allowlist 投影、401/403 与越权测试
- 结论：**通过**。9 个测试文件 82 项全部通过；typecheck 通过；守卫在真实 HTTP + 真实会话 + 真实数据库下验证。

## 1. 交付物

| 文件 | 内容 |
| --- | --- |
| `backend/src/auth/guards.ts` | `authenticate`、`requireRole`、`requireDepartmentScope`、`assertDepartmentAccess`、`canAccessDepartment` |
| `backend/src/auth/projection.ts` | `projectFields`、`projectList`、`assertNoFields`、`projectForRole`、`COST_FIELDS` |
| `backend/tests/integration/guards.test.ts` | 17 项真实 HTTP 权限测试 |
| `backend/tests/unit/projection.test.ts` | 10 项投影/断言单元测试 |
| `docs/permissions.md` | 角色矩阵、对象/字段规则、实现映射、限制 |
| `docs/api-contract.md` | 增加授权约定与 403 语义 |

## 2. 设计要点

### 守卫自行解析会话

`requireRole` / `requireDepartmentScope` 在 `request.auth` 为空时自己调用 `requireAuth`，而不是假设前一个 hook 已经执行。这样即使路由漏写 `authenticate`，也不会把“带有效 Cookie 的请求”当成匿名（那会导致误判 401），同时仍保证无效会话 401。

### 对象级：部门隔离

- 管理员不挂部门，可跨部门；
- 现场角色必须属于目标部门，否则 403（不是 404，避免枚举其他部门资源）；
- `requireDepartmentScope()` 检查路由参数，加载资源后还应调用 `assertDepartmentAccess(user, row.departmentId)` 做二次核对，防止参数与资源不一致。

### 字段级：allowlist，不是删字段

`projectFields(source, allowed)` 只复制允许键，缺失可选字段保持缺失；嵌套对象必须显式投影（例如订单 → 明细 → 单价）。`assertNoFields` 递归检查成本字段是否混入，发现即抛错（编程错误，不返回 200 误导调用方）。`projectForRole` 适合条件字段：先按任务开关生成允许列表，再断言没有其他成本字段漏出。

成本字段清单集中定义：`purchasePriceCents`、`purchaseUnitPriceCents`、`salePriceCents`、`saleUnitPriceCents`、`unitPriceCents`、`processPriceCents`、`costCents`、`totalCostCents`、`profitCents`、`grossMarginBp`。

### 身份来源

不读取 `x-role`、`x-user-id`、请求体 `actorId`。审计 actor 必须取自 `request.auth.user.id`，不能用客户端传值。

## 3. 测试证据

`guards.test.ts` 使用真实 `buildApp`，在 listen 前挂载测试专用路由（不进入生产路由表），走真实 Cookie、错误处理与会话查库：

- 匿名 → 401 `UNAUTHENTICATED`，带 `requestId`；伪造 token → 401。
- 伪造 `x-role: ADMIN` / `x-user-id` → 仍 401；包装会话提交 `actorId: admin` → 403。
- 品控访问管理员路由 → 403；管理员 → 200。
- PRO-A 访问 PROD-B 部门资源 → 403；访问本部门 → 200；管理员任意部门 → 200。
- 物流/品控/包装访问生产部门 → 403；匿名部门请求 → 401（不是 403）。
- 品控响应文本不含采购价/销售价/利润/工艺价；生产仅含工艺价；管理员可见成本；`internalNote` 等未列入 allowlist 的字段不出现。

`projection.test.ts` 覆盖：只取允许键、falsy 值保留、列表投影、不复制继承属性、嵌套/数组路径、循环引用、成本断言、条件放行。

全量：

```text
Test Files  9 passed (9)
Tests       82 passed (82)
```

## 4. 已知限制

- 当前对象级只有“部门”一层，尚未按任务负责人（`assigneeId`）细分；T18 生产任务落地时补人级检查。
- 附件下载、导出必须复用本守卫并检查所属订单/部门；仅靠 UUID 不可猜不等于授权（T24/T28）。
- 角色权限是静态代码，没有管理员可配置的权限表；改动需走代码与测试。
- 守卫测试中的 `/test/*` 路由只在测试进程注册，生产 `buildApp` 不包含。
