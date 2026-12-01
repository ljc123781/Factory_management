# M 验收补强与响应式证据

日期：2026-12-01
基线：`45a7067`（T36）
范围：按 04/05 自查后经确认的 P0 + P1 + 响应式证据。

## 1. 补强内容

### R24 草稿与换人隔离

- 到货、生产原本保存完整草稿；本次补齐包装、发货。
- 包装草稿 `PackingDraft { key, quantity, remark }` 存 `sessionStorage['factory:packing-attempt:<orderId>']`；发货草稿使用 `factory:shipment-attempt:<orderId>`。
- 打开弹层时恢复数量、备注与原幂等键；若存在未确认草稿，显示“结果未知”警告，确认按钮禁用，可刷新结果或同键重试。
- 提交前写草稿；成功或明确 4xx 清除；超时/网络失败保留。刷新结果成功同样清除。
- `AuthProvider` 在登录成功和登出后遍历 `sessionStorage` 删除所有 `factory:*`，换操作人不继承前人的写入意图。

### A19 幂等跨主体

- `runIdempotent` 命中已有键时比较 `actorId`；不一致返回 409 `IDEMPOTENCY_KEY_REUSED`，不再返回其他管理员的历史响应。
- 库存新键仍按 scope/key 抢占；同键同体同人重放行为不变。

### A20 / A32 测试补齐

- `inventory.test.ts` 增至 9 项，新增跨管理员同键重放 409，库存和流水均不变。
- `reliability.test.ts` 增至 5 项，新增 20 轮两个独立 `+1` 从 10 到 12。
- A32 除库存/流水/幂等回滚外，断言事务外存在 `post.failed` 失败审计（`HttpRequest`、500、`INTERNAL_ERROR`、请求路径），且没有成功库存审计。

### 响应式布局

- 管理端页头在 ≤991px 隐藏标题、收紧用户信息；侧栏触发器移到左上，不再压住页面标题。
- 看板利润汇总改为 `xs=24 sm=12 lg=6`，390px 下单列显示。
- 订单、包装/发货记录、产品明细、附件表格设置横向滚动区；窄屏保留横向滑动而不是把列压成竖排。
- 仍保留的降级：390px 下订单详情很长，宽表格需横向滑动；不声称手机端完美排版。

### 干净安装与回退说明

- README 明确 `pnpm install --frozen-lockfile`、`db:generate`、`db:deploy`；`install-db.ps1` 缺 zip 时给出下载地址和 `-ZipPath` 示例。
- 统一 Node ≥22（实测 v24.21.0）。
- `docs/operations.md` 增加应用回退与迁移风险：Git 回退不会回滚数据库；迁移没有 down；schema 不兼容时只能恢复备份或前向修复。

## 2. 验证结果

| 项目 | 结果 |
| --- | --- |
| 定向测试 | inventory 9 项 + reliability 5 项，14/14 通过 |
| 全量后端 | 30 文件 239 项通过（155.74s） |
| 前端构建 | 3175 modules，1,430.69 kB（gzip 445.44 kB） |
| A31 草稿/换人 | 10/10 通过，订单 `ORD-20261201-0002` |
| 响应式 | 1440×900、1024×768、390×844，6/6 无横向页面溢出 |
| verify | PASS=11 FAIL=0 SKIP=1；backend tests 146.56s、25 条迁移、typecheck/build/health/ready 通过，仅未启动的 Vite dev proxy 跳过 |

证据：

- `tests/reports/evidence/A31-drafts.json`、`A31-packing-draft.png`、`A31-packing-restored.png`、`A31-shipping-draft.png`、`A31-shipping-restored.png`
- `tests/reports/evidence/T36-responsive.json`、`T36-responsive-dashboard-{1440,1024,390}.png`、`T36-responsive-order-{1440,1024,390}.png`

## 3. 限制

- 草稿只存在当前浏览器 `sessionStorage`，不跨设备/浏览器同步；没有自动待同步队列（F 未选做）。
- 390px 宽表格需要横向滑动；页面不横向溢出，但信息密度高。
- 幂等键仍按 scope/key 唯一；跨操作人重放被拒绝，不会为不同操作人保存第二份结果。
