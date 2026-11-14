# T34 干净环境与浏览器闭环

## 目标

在全新目录从仓库克隆，按 README 完成依赖安装、Prisma Client 生成、迁移与受控 seed，启动前后端后用真实浏览器验证：

- 五角色走完整订单流程，详情页展示已完成与九阶段；
- 停止再启动 API 后订单仍可读；
- 第二个浏览器会话重新登录后仍能看到同一订单；
- 关闭后端时前端显示明确的不可用提示，而不是样例数据或空列表假成功。

对应任务包 A33（干净环境/迁移/重启）与 A34（备份恢复）的浏览器侧剩余验收；T33 已完成数据库/API 层的迁移与恢复演练。

## 干净检出

| 项 | 值 |
| --- | --- |
| 目录 | `D:\data\factory-t34-clean` |
| 基线提交 | `af6aa20` |
| 安装 | `pnpm install --frozen-lockfile`，32.5s |
| 数据库 | `factory_clean_t34`（独立于 dev/test） |
| 迁移 | 25 条，`db:deploy` |
| seed | 5 部门 / 6 员工 / 6 用户，`SEED_CONFIRM_DATABASE=factory_clean_t34` |
| API | `127.0.0.1:3103` |
| 前端 | preview 4175，`VITE_API_PROXY=http://127.0.0.1:3103` |

### 首次初始化发现

干净 clone 后直接 `db:seed` 报 `@prisma/client` 缺少 `DepartmentCategory` 导出。原因是 `pnpm install` 不会自动执行 `prisma generate`，而 README 首启步骤只写了 seed。补充 `db:generate`、`db:deploy` 后初始化成功；README 与 `docs/operations.md` 已同步修正。

## 浏览器闭环

`tests/reports/evidence/t34-clean.mjs` 在干净检出上启动 API，再用管理员 Cookie 和无头 Edge 操作页面。

1. 五角色登录，通过 API 建客户/供应商/配件和 100×¥12.50 订单。
2. 走采购→到货→生产→报工→质检→PASS→包装→触发发货→发货。
3. 浏览器打开订单详情，断言状态“已完成”、九阶段与金额。
4. 停止 API 后刷新页面，断言出现“无法确认登录状态”和“后端不可用时不会用本地假身份继续”。
5. 重启 API 后读回订单；用第二个 Edge profile 重新登录，仍能看到同一订单与九阶段。

结果：`T34-clean-environment.json` **8/8 PASS**；订单 `ORD-20261114-0003`，金额 125000 分；`_prisma_migrations` 实测 25 条已应用。

## 证据

- `tests/reports/evidence/T34-clean-environment.json`
- `T34-clean-order.png`：干净环境全流程订单详情
- `T34-backend-down.png`：后端关闭时的明确错误页
- `T34-clean-second-browser.png`：第二浏览器会话读回订单
- `tests/reports/evidence/t34-clean.mjs`：可重跑脚本（结束会停止 API、清理 Edge profile）

## 限制

- 干净环境是独立数据库与独立检出，不替代生产部署编排；F 的部署/健康检查/CORS 未做。
- 备份恢复的数据层证据见 T33；本任务只补浏览器闭环与干净安装。
- 浏览器验证使用本机无头 Edge，连接 `127.0.0.1` 预览服务。
