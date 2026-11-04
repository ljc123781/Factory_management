# T04 记录：前端骨架、API 客户端、五状态、布局

- 记录 ID：T04-20261104
- 需求/场景：R27（工程交付）；为 A02/A33 的页面链路做准备
- 执行时间：2026-11-04 22:15–22:35（Asia/Shanghai）
- 环境：Node v24.21.0，Vite 8.3.5，React 19.3.1，Ant Design 6.6.8，React Router 7.18.5，TanStack Query 5.105.3

## 实现

- `src/lib/api.ts`：统一 `/api/v1` 前缀、`credentials: 'include'`、JSON 错误映射为 `ApiError`（状态码、业务错误码、requestId、details），网络失败返回 `NETWORK_ERROR`。
- `src/components/AsyncState.tsx`：加载、空、错误、成功、网络失败提示；错误页展示 requestId，不用样例数据兜底。
- `src/app/AdminLayout.tsx`、`TabletLayout.tsx`：管理端侧边栏、现场端顶部栏 + 底部导航（390px 宽可用）。
- 路由：`/login`、`/admin/*`（看板/订单/基础数据/库存/通知/异常）、`/tablet/*`（物流/生产/品控/包装）。
- `src/pages/admin/DashboardPage.tsx`：真实调用 `GET /api/v1/health`，用于验证代理与请求状态链路。
- 其余页面为明确的占位页，标注对应任务编号，不提供假数据。

## 验证

```text
pnpm --filter @factory/frontend build
  ✓ 3161 modules transformed
  ✓ dist/index.html 0.41 kB
  ✓ dist/assets/index-*.js 715.89 kB │ gzip 231.26 kB
  ✓ built in 849ms

GET http://127.0.0.1:5173/                 → 200（569 bytes）
GET http://127.0.0.1:5173/api/v1/health    → 200 {"status":"ok","version":"0.1.0",...}
```

- Vite proxy `/api` → `http://127.0.0.1:3000` 生效，开发期无需 CORS 配置。
- 页面关闭后端时，看板请求显示“无法连接服务器”，不会显示假数据（代码路径已实现，待 T34 做断网截图证据）。

## 已知限制

- 尚未接入登录/路由守卫（T09）。
- 初始包 716 kB（gzip 231 kB），超过 Vite 500 kB 提示；属可接受范围，T34 前可按路由懒加载优化。
- 未执行真实浏览器渲染截图；T34 用浏览器补证据。

## 下一步

T05：幂等执行器、审计写入器、金额工具、测试夹具（真实 HTTP + 测试库）。
