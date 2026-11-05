# T09 记录：登录页、角色入口与浏览器端到端验证

- 日期：2026-11-05（Asia/Shanghai）
- 范围：登录页、按角色跳转、退出清空查询缓存、现场端显示当前身份
- 结论：**通过**。真实浏览器（Edge headless + 生产构建预览）14 项检查全部通过，截图已留存。

## 1. 交付物

| 文件 | 内容 |
| --- | --- |
| `frontend/src/auth/types.ts` | 角色、部门、当前用户与登录入参类型 |
| `frontend/src/auth/roles.ts` | 角色显示名、角色首页、路径访问判断 |
| `frontend/src/auth/AuthProvider.tsx` | `/auth/me` 查询、登录/退出 mutation、缓存清理 |
| `frontend/src/auth/guards.tsx` | `RequireAuth`、`RequireRole`、`SessionLoading`、`RoleHomeRedirect` |
| `frontend/src/pages/LoginPage.tsx` | 登录表单、演示账号一键填充、错误提示 |
| `frontend/src/app/AdminLayout.tsx` | 管理端身份信息与退出 |
| `frontend/src/app/TabletLayout.tsx` | 现场端身份信息、按角色过滤菜单、退出 |
| `frontend/src/App.tsx` | 公开登录页 + 受保护路由 + 角色路由 |
| `frontend/src/styles/global.css` | 登录页双栏布局与窄屏适配 |
| `frontend/vite.config.ts` | `preview` 启动配置（4173，代理 `/api`） |
| `tests/reports/evidence/T09-*.png` | 登录页、品控现场端、管理员看板截图 |

## 2. 行为

### 登录与跳转

- 匿名访问任意受保护路径 → `/login`，并记录来源 `state.from`。
- 登录成功：来源允许当前角色则回跳，否则去角色首页。
- 管理员 → `/admin`；物流/生产/品控/包装 → 各自 `/tablet/*`。
- 已登录再访问 `/login` → 角色首页。
- 演示账号按钮只填充表单，不自动提交，密码固定 `Factory123!`。

### 路由守卫

- 前端守卫是体验层，后端守卫才是安全边界；两者判断规则一致。
- 现场角色访问 `/admin` 或别的部门 `/tablet/*` → 重定向到自己的首页，不显示 403 页面（避免泄露存在性）。
- 管理员可访问全部现场端页面。

### 会话与缓存

- 刷新页面后 `/auth/me` 恢复身份，Cookie 会话保持。
- 登录成功清除除 `auth` 外的查询缓存，防止沿用上一位用户的列表数据。
- 退出调用后端撤销会话，清空全部查询缓存并置空身份，再跳登录页。
- 退出后浏览器后退或直接访问受保护路径仍回到 `/login`（会话已在服务端撤销）。

## 3. 验证方式与证据

生产构建 + `vite preview`（4173）上，用 Edge headless 通过 CDP 执行真实点击与输入：

```text
PASS anonymous /admin/orders -> /login
PASS QC login -> /tablet/qc
PASS tablet shows name + role + department
PASS QC tablet has no admin navigation
PASS QC direct /admin -> own home
PASS QC direct /tablet/logistics -> own home
PASS cookie session survives reload
PASS logout -> /login
PASS after logout /tablet/qc -> /login
PASS admin login -> /admin
PASS admin sees dashboard + admin nav
PASS production login -> /tablet/production
PASS production identity is 生产一部员工 / 生产一部
PASS no uncaught browser exceptions
RESULT 14/14 passed
```

截图：

- `tests/reports/evidence/T09-login.png`
- `tests/reports/evidence/T09-qc-tablet.png`
- `tests/reports/evidence/T09-admin.png`

其他检查：

```text
pnpm -r typecheck                     通过
pnpm -C frontend build                通过（3164 modules）
.\scripts\verify.cmd                  PASS=12 FAIL=0 SKIP=0（服务运行时）
```

## 4. 过程中发现的问题

- Vite dev 模式下无头 Edge 出现 `ERR_NETWORK_ACCESS_DENIED` 加载模块；生产预览正常，因此浏览器验证统一走 4173。这不是应用代码问题，但说明无头浏览器在 dev 模式下的网络沙箱不可靠。
- 测试脚本最初把账号显示名当成员工姓名（陈静/张伟），实际种子账号显示名为“品控专员/生产一部员工”，已按真实数据修正断言。
- 无头 Edge 多标签/旧配置会导致 CDP 连接到错误页面；验证脚本改为单标签、干净 `user-data-dir`，并在网络错误时重试登录。
- 登录/退出在浏览器网络被拒时只会停留在当前页，没有 toast；正常网络下不受影响，列入体验改进。

## 5. 已知限制

- 没有“记住我”、密码找回、登录失败锁定；演示环境可接受。
- 角色入口是代码内置映射，新增角色需改代码与测试。
- 现场端页面仍是骨架，队列内容在 T23；本步只验证身份、路由与退出。
- 未做移动端真机测试；仅 1024×768 与 1280×900 两档视口截图。
