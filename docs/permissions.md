# 权限与字段可见性

版本：v1.1（2026-12-14，T08 基线及 T17–T36 实现复核）
依据：`01_考核任务包_v1.2/03_架构数据接口与安全规范.md` 第 6 节；验收场景 A01、A02。

## 1. 原则

1. **认证回答“你是谁”，授权回答“你能做什么”。** 前端隐藏按钮只是交互辅助，所有权限在后端执行。
2. **身份只来自服务端会话。** 不读取 `x-role`、`x-user-id`、请求体 `actorId` 作为身份；这些值即使伪造也不影响判断。
3. **对象级与字段级分开检查。** “能看这张生产任务”不等于“能看它的工艺单价”，更不等于“能看采购价/销售价/利润”。
4. **默认拒绝。** 未列出的角色即无权限；序列化使用允许字段清单（allowlist），不用“递归删掉几个敏感字段”的 denylist。

## 2. 角色与部门

| 角色 | 部门类别 | 数据范围 |
| --- | --- | --- |
| `ADMIN` | 无部门 | 全部业务数据、成本、利润、主数据、库存、导出、通知与异常查看；不提供审计管理界面 |
| `LOGISTICS` | `LOGISTICS` | 到货登记、发货登记；无价格 |
| `PRODUCTION` | `PRODUCTION` | 仅本部门生产任务；工艺单价仅在任务开关开启时可见 |
| `QC` | `QC` | 质检录入与查看；无价格 |
| `PACKAGING` | `PACKAGING` | 包装任务；无价格 |

`AdminUser.departmentId` 对现场角色必填，部门类别必须匹配角色（`backend/src/auth/policy.ts` 的 `departmentMatchesRole`）。管理员不挂部门，因此不参与部门隔离。账号或部门停用后，下一次请求即失效。

## 3. 动作权限矩阵

| 动作 | 管理员 | 物流 | 生产 | 品控 | 包装 |
| --- | --- | --- | --- | --- | --- |
| 主数据、订单、成本、利润、库存、导出 | 是 | 否 | 否 | 否 | 否 |
| 到货登记 | 查看 | 是 | 否 | 否 | 否 |
| 发货任务触发 | 是 | 查看/登记 | 否 | 否 | 否 |
| 生产下发 | 是 | 否 | 否 | 否 | 否 |
| 生产报工 | 查看 | 否 | 仅本部门任务 | 否 | 否 |
| 质检下发 | 是 | 否 | 否 | 否 | 否 |
| 质检录入 | 查看 | 否 | 否 | 是 | 否 |
| 质检放行 | 是 | 否 | 否 | 否 | 否 |
| 包装下发 | 是 | 否 | 否 | 否 | 否 |
| 包装录入 | 查看 | 否 | 否 | 否 | 是 |
| 单价 | 全部授权范围 | 无 | 仅开关允许的该任务工艺价 | 无 | 无 |
| 异常上报 | 查看全部，不能提交 | 自己职责 | 自己职责 | 自己职责 | 自己职责 |
| 账号管理 | 是 | 否 | 否 | 否 | 否 |
| 审计 | 仅数据库留痕，无检索/修改 API | 无 | 无 | 无 | 无 |

电镀属于 F，当前未实现，因此不存在电镀收发权限；异常上报当前没有处理状态、处理人、处理反馈或处理动作；管理员账号只有单一 `ADMIN` 角色，不存在“高权限管理员”分支。

## 4. 实现映射

| 能力 | 代码 | 说明 |
| --- | --- | --- |
| 解析会话 | `backend/src/auth/session.ts` `requireAuth` | 每请求查库，读取最新角色/部门/停用状态 |
| 填充身份 | `backend/src/auth/guards.ts` `authenticate` | 写入 `request.auth`，供 handler 使用 |
| 角色守卫 | `guards.ts` `requireRole(...roles)` | 未登录 401，角色不符 403；守卫会自行解析会话，漏写 `authenticate` 也不会把有效 Cookie 当匿名 |
| 部门守卫 | `guards.ts` `requireDepartmentScope(param)` | 管理员放行；现场角色只能访问本部门，403 不泄露资源是否存在 |
| 行级检查 | `guards.ts` `assertDepartmentAccess(user, departmentId)` | 加载资源后再次核对，防止只信路由参数 |
| 字段裁剪 | `backend/src/auth/projection.ts` `projectFields` / `projectForRole` | 只复制允许字段；嵌套对象需显式投影 |
| 防漏断言 | `projection.ts` `assertNoFields` | 发现成本字段混入即抛错（编程错误，返回 500 而不泄露数据） |

### 成本字段清单

`purchasePriceCents`、`purchaseUnitPriceCents`、`salePriceCents`、`saleUnitPriceCents`、`unitPriceCents`、`processPriceCents`、`costCents`、`totalCostCents`、`profitCents`、`grossMarginBp`。

管理员可全部返回；生产角色只有在对应生产任务“单价可见”开关开启时才返回该任务的 `processPriceCents`；物流/品控/包装不返回任何成本字段，判断按任务逐条执行。

### 使用方式

```ts
app.get('/api/v1/...', { preHandler: [requireRole('ADMIN')] }, handler);

app.get('/api/v1/site/tasks/:departmentId', {
  preHandler: [requireDepartmentScope()],
}, async (request) => {
  const task = await loadTask(request.params.departmentId);
  assertDepartmentAccess(request.auth!.user, task.departmentId); // 行级二次核对
  return projectFields(task, visibleTaskFields(request.auth!.user, task));
});
```

列表、详情、导出、附件、错误信息都要走同一套投影；导出不能直接 `SELECT *` 后序列化。

## 5. 错误语义

| 状态 | code | 场景 |
| --- | --- | --- |
| 401 | `UNAUTHENTICATED` | 无 Cookie、会话过期/撤销、账号停用、部门失配 |
| 403 | `FORBIDDEN` | 已登录但角色或部门不允许 |
| 404 | `NOT_FOUND` | 资源确实不存在；跨部门默认用 403，避免枚举 |

请求体中的 `actorId`、`role` 不参与鉴权；所有审计的 actor 取自 `request.auth.user.id`。

## 6. 测试证据

`backend/tests/integration/guards.test.ts`（17 项）：

- 无 Cookie → 401；伪造 session token → 401；伪造 `x-role: ADMIN` → 仍 401。
- 品控访问管理员路由 → 403；管理员 → 200。
- 请求体 `actorId: admin` + 包装会话 → 仍 403。
- PRO-A 访问 PROD-B 部门资源 → 403；访问本部门 → 200；管理员跨部门 → 200。
- 物流/品控/包装访问生产部门资源 → 403；匿名访问部门资源 → 401 而非 403。
- 品控响应不含采购价/销售价/利润/工艺价；生产响应只有工艺价；管理员可见成本；未列入 allowlist 的字段不出现。

`backend/tests/unit/projection.test.ts`（9 项）：allowlist、falsy 值、继承属性、嵌套/数组路径、循环引用、成本字段断言、条件放行。

全量：30 个测试文件 241 项通过（2026-12-14）。

## 7. 已知限制

- 当前只有“角色 + 部门”两级，没有按人分配任务负责人。
- 文件下载与预览复用登录及对象鉴权，并检查文件所属订单；管理员可访问全部附件，普通角色不能访问管理员附件接口。
- 权限矩阵是静态代码；若以后需要管理员配置角色，需新增权限表与缓存失效策略，不能直接改前端菜单。
- 审计接口只提供写审计记录，不提供管理员查询、删除或修改入口；审计记录只能通过数据库或运维手段读取。
