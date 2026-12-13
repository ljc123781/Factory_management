# 任务清单

版本/日期：v1 / 2026-11-04 ｜ 关联计划：[plan.md](plan.md)

状态说明：`未开始` / `进行中` / `已完成` / `阻塞`。只有实际验证并留下证据才标“已完成”。

## 总览

| ID | 内容 | 需求 | 状态 |
| --- | --- | --- | --- |
| T01 | 工作区、pnpm workspace、Git | R27 | 已完成 |
| T02 | PostgreSQL 便携版 + dev/test 库 + 脚本 | R26 | 已完成 |
| T03 | 后端骨架、配置校验、统一错误、health/ready | R25/R26 | 已完成 |
| T04 | 前端骨架、api 客户端、五状态、布局 | R27 | 已完成 |
| T05 | 幂等执行器、审计写入器、金额工具、测试夹具 | R25 | 已完成 |
| T06 | 身份数据模型（用户/会话/部门/员工） | R01 | 已完成 |
| T07 | 登录/登出/me，Cookie + scrypt | R01 | 已完成 |
| T08 | 认证/角色/对象/字段权限 + 401/403 测试 | R01/R08 | 已完成 |
| T09 | 登录页与角色入口，切换身份清缓存 | R01 | 已完成 |
| T10 | 主数据 API（客户/供应商/配件/部门/员工） | R02 | 已完成 |
| T11 | 主数据页面 + A03 | R02 | 已完成 |
| T12 | 订单/明细模型、单号、快照、整数分 | R03 | 已完成 |
| T13 | 建单/列表/详情/operation-summary | R03/R16 | 已完成 |
| T14 | 建单与列表页面 + A04 | R03 | 已完成 |
| T15 | 采购单 API/页面 + A06 | R04 | 已完成 |
| T16 | 到货 + 幂等 + 累计守卫 | R05/R25 | 已完成 |
| T17 | 到货页面 + 未知结果重试 + A07 | R05/R24 | 已完成 |
| T18 | 生产下发/反馈 + A10 | R07 | 已完成 |
| T19 | 质检录入 + PASS 决策 + A12 | R09 | 已完成 |
| T20 | 包装闸门 + A14 | R10 | 已完成 |
| T21 | 发货闸门 + A15 | R11 | 已完成 |
| T22 | 状态机/时间线/动作守卫 + A23 | R16 | 已完成 |
| T23 | 现场四队列（物流/生产/品控/包装） | R01/R07 | 已完成 |
| T24 | 库存原子调整 + 首建唯一 + 流水 | R13/R14 | 已完成 |
| T25 | 幂等/并发测试套件 + A32 | R25 | 已完成 |
| T26 | 利润（整数分口径）+ A22 | R15 | 已完成 |
| T27 | 附件上传下载与鉴权 + A24 | R17 | 已完成 |
| T28 | 订单 xlsx 导出 + A26 | R19 | 已完成 |
| T29 | 关键事件通知 + A27 | R20 | 已完成 |
| T30 | 看板统计 + A28 | R21 | 已完成 |
| T31 | 异常上报 + A29 | R22 | 已完成 |
| T32 | 审计接入 + A30 | R23 | 已完成 |
| T33 | 迁移/seed/备份恢复 + A33/A34 | R26 | 已完成 |
| T34 | 干净环境与浏览器闭环 | R26 | 已完成 |
| T35 | 文档定稿与功能状态表 | R27 | 已完成 |
| T36 | 演示彩排与提交 | R27 | 已完成 |
| M | M 验收补强（R24/A19/A20/响应式） | R24/R25/R27 | 已完成 |

## T36：演示彩排与提交（已完成）

- [x] 隔离库 `factory_t36_demo`：25 条迁移 + 受控 seed；API 3104、preview 4176
- [x] 五角色真实登录，100 件订单从建单到发货完成；金额 125000 分、状态 COMPLETED
- [x] 13 条订单事件、九阶段与电镀“不适用”核对；利润 87800 分/70.24%
- [x] 附件 91 字节上传/下载逐字节一致；该订单 13 条通知；看板已完成计数 1
- [x] xlsx 导出包含该订单且金额 ¥1,250.00
- [x] 浏览器看板、订单详情、通知页截图；`T36-rehearsal.json` 16/16 PASS
- [x] `docs/demo-script.md`：12–15 分钟演示顺序、预期数字与失败回退
- [x] `SUBMISSION.md`：范围、启动、验证、证据、限制、依赖许可、AI 使用
- [x] `tests/reports/T36-rehearsal.md`；README/feature-status R27 更新
- [x] 全量回归、verify、最终提交与源码包

## M 验收补强（已完成）

- [x] R24：包装/发货保存 `{key,quantity,remark}` 草稿，刷新恢复；登录/退出清空 `factory:*`，换人不继承
- [x] A31 浏览器证据 10/10：包装 50 件、发货 40 件草稿恢复、登出清空、换物流登录仍为空
- [x] A19：`runIdempotent` 重放前比较 `actorId`，跨管理员同键返回 409，库存/流水不变
- [x] A20：reliability 补 20 轮 `+1` 10→12；A32 补事务外失败审计断言
- [x] 响应式 1440×900、1024×768、390×844：页头、利润汇总、表格滚动修复；6/6 通过
- [x] README/operations 补干净安装、Node ≥22、回退与迁移风险；install-db 缺 zip 给下载地址
- [x] feature-status v3.9、追溯表、PRD、SUBMISSION 同步为 25 条 M 已实现、241 项测试
- [x] 安全复核：金额上限 `AMOUNT_OVERFLOW`、登录失败 5 次/15 分钟限流、CSP/安全响应头、CORS 示例、死代码清理
- [x] 前端路由懒加载 + antd 子模块拆包，去除单 chunk 过大警告；审计断言改为具体类型，HTTP JSON 夹具仍保留测试侧显式 any 边界
- [x] `tests/reports/M-acceptance-fixes.md`；全量 241 项、verify、tag `m-final`、源码包

## T35：文档定稿与功能状态表（已完成）

- [x] 新增 `PRD-factory.md`：角色、端到端流程、业务规则、R01–R27 M 范围、F 不做项、验收与 R24 真实限制
- [x] 新增 `docs/需求追溯表.csv`：27 行，含 M/F、验收、实现、接口、表、测试/证据、状态与限制
- [x] 新增 `docs/ai-log.md`：5 个真实 AI 协作案例（时间线选择器、固定定位截图、multipart 穿越、干净安装 generate、恢复金额 SQL），保留失败与复测
- [x] `docs/feature-status.md` v3.6：R27 改已实现；R24 保持“部分实现”并更新限制，不把全站弱网写成完成
- [x] `docs/README.md` v1.8：文档索引/版本/证据目录/阅读顺序；删除不存在的 `state-and-quantity.md`、`traceability.csv`
- [x] README 状态改 T01–T35，新增文档导航，已知限制补 R24/T35；首次启动命令与 T34 干净安装实测一致
- [x] 文档路径/链接检查通过；A35 文档审计 6 项通过
- [x] 记录 `tests/reports/T35-docs.md` 与 `tests/reports/evidence/A35-docs.json`
- [x] 全量回归、`verify.cmd`、提交推送

## T34：干净环境与浏览器闭环（已完成）

- [x] 在独立目录 `D:\data\factory-t34-clean` 从 `af6aa20` clone，`pnpm install --frozen-lockfile` 成功
- [x] 独立 `.env`（PORT 3103、`factory_clean_t34`、隔离 uploads）；`db:generate`、`db:deploy`（25 条迁移）、受控 seed 成功
- [x] 发现并修正干净安装缺口：README 首启补 `db:generate` 与 `db:deploy`，`docs/operations.md` 同步
- [x] 五角色真实 API 全流程建单并完成 100 件订单；浏览器核对已完成状态与九阶段
- [x] 停止/重启 API 后订单仍可读；第二个 Edge profile 重新登录后仍可见
- [x] 关闭后端时前端显示“无法确认登录状态”，不展示样例或空列表假成功
- [x] `t34-clean.mjs` 8/8 PASS、`T34-clean-environment.json`；截图 `T34-clean-order.png`、`T34-backend-down.png`、`T34-clean-second-browser.png`
- [x] `tests/reports/T34-clean.md`；README/feature-status R26 更新
- [x] 全量回归 30 文件 237 项通过；`verify.cmd` PASS=11 FAIL=0 SKIP=1；提交推送

## T33：迁移/seed/备份恢复（已完成）

- [x] `scripts/backup.cmd` / `backup.ps1`：校验库名，`pg_dump -Fc`，复制 `backend/uploads`，生成 `manifest.json`（SHA-256、字节、git commit、pg_dump 版本）
- [x] `scripts/restore.cmd` / `restore.ps1`：拒绝覆盖源库/`factory_dev`/`factory_test`/系统库；目标库或上传目录存在需 `-Force`；恢复附件到隔离目录
- [x] `backend/prisma/seed.ts`：生产需 `SEED_ALLOW_PRODUCTION=1`，非 `_dev` 库需 `SEED_CONFIRM_DATABASE=<库名>`，测试库仍受 `SEED_ALLOW_TEST=1` 保护
- [x] `frontend/vite.config.ts` 支持 `VITE_API_PROXY`，便于隔离 API 端口做干净环境验收
- [x] `tests/reports/evidence/a33-a34-drill.mjs`：`factory_clean_t33` 25 条迁移 + seed；API 建 100 件订单并上传 PDF；停止/重启后读回；备份后恢复到 `factory_restore_t33` 并逐字节下载
- [x] `A33-A34-drill.json` 15/15 PASS；`T33-restore-result.json` 记录 orders=1、attachments=1、audit=7、金额 125000，源库未变
- [x] `docs/operations.md` 增干净库/受控 seed/备份恢复操作；README、feature-status R26 更新
- [x] `tests/reports/T33-clean-backup-restore.md`、全量回归（30 文件 237 项）、`verify.cmd` PASS=11 FAIL=0 SKIP=1、提交推送

## T32：审计接入（已完成）

- [x] 成功写操作与业务同事务写 `AuditLog`；已有 13 个写入口全部带 `requestId/actorId/resource/result`
- [x] 全局 `onError` 仅为 POST/PUT/PATCH/DELETE 追加 `FAILURE` 审计，`resourceType=HttpRequest`，metadata 仅 method/path/statusCode/errorCode
- [x] 失败审计在业务事务外落库，事务回滚不会吞掉失败记录；不保存请求体、密码、令牌
- [x] 通知标记已读补 `notification.read` 审计；重复标记幂等不重复写
- [x] `redact()` 递归遮蔽密码/secret/token/cookie/session 等；响应 `x-request-id` 与审计 `requestId` 一致
- [x] 无审计查询/修改/删除接口；PATCH/PUT/DELETE `/api/v1/audit-logs/:id` 均 404
- [x] 4 项审计集成测试：成功关联、失败持久化且无 body、登录成功/失败无秘密、改删接口 404 且总数不变
- [x] A30 API+DB 26 项全部通过：`A30-audit.json`
- [x] `tests/reports/T32-audit.md`；API 合同 v1.5、数据字典 v1.5、功能状态 v3.3
- [x] 全量回归 30 文件 237 项通过；`verify.cmd` PASS=11 FAIL=0 SKIP=1；提交推送

## T31：异常上报（已完成）

- [x] `ExceptionReport` 模型：订单/任务/上报人快照；订单 Restrict、任务 SetNull、上报人 Restrict
- [x] 迁移 `20261112121959_t31_exception_reports`、`20261112122030_t31_exception_checks`；dev/test 均 25 条
- [x] `POST /api/v1/tablet/exceptions`：现场四角色，订单必填，任务须属于订单且限本部门，描述 5–1000
- [x] `GET /exceptions/options`：生产仅本部门未完成任务，其他现场角色订单级；ADMIN 不可用
- [x] `GET /exceptions`、`GET /exceptions/:id`：现场只看自己，ADMIN 看全部；无 PATCH
- [x] 上报与 `AuditLog exception.report` 同事务；不修改订单/任务数量或状态
- [x] 管理端异常列表/详情 Drawer；现场异常上报页与“我的上报记录”；平板导航新增“异常”
- [x] 6 项集成测试：本部门上报/快照/审计/完成量不变、跨部门/错订单/非生产角色拒绝、描述校验、现场隔离、其他角色订单级、options
- [x] A29 浏览器 10 项通过：PRO-A 本部门上报、跨部门 403、ADMIN 可见详情、完成量仍 0
- [x] `tests/reports/T31-exceptions.md`；API 合同 v1.4、数据字典 v1.4、功能状态 v3.2
- [x] 全量回归 29 文件 233 项通过；`verify.cmd` PASS=11 FAIL=0 SKIP=1
- [x] 提交并推送

## T30：看板统计（已完成）

- [x] `GET /dashboard/order-stats`：八态计数（含 0）、`totalOrders` 为八项之和、`scope=ALL_ORDERS`
- [x] `GET /dashboard/production-progress`：任务状态计数、下发/报工数量、进度基点；说明无工时不计算每小时产能
- [x] `GET /dashboard/profit-stats`：逐单复用利润口径，汇总销售额/采购/生产/毛利/毛利率，`byOrder` 供下钻
- [x] 三端点均只读、仅 ADMIN；不新增表，全部由订单/采购/生产/报工实时聚合
- [x] 看板页：KPI、八态卡片（点击下钻）、生产进度、利润汇总、逐单毛利表、空数据提示
- [x] `OrdersPage.tsx` 读取 URL `status/search` 初始筛选，支持下钻
- [x] 5 项集成测试：空库全 0、八态计数与列表逐项一致、生产 2100/1900=90.48%、毛利与逐单核对、权限
- [x] A28 浏览器 12 项通过：34 张订单计数/下钻 7 张已完成、毛利 ¥31,283.00、无虚构每小时产能、现场 403/匿名 401
- [x] `tests/reports/T30-dashboard.md`；API 合同 v1.3、数据字典 v1.3、功能状态 v3.1
- [x] 全量回归 28 文件 227 项通过；`verify.cmd` PASS=11 FAIL=0 SKIP=1
- [x] 提交 `9e8bf1a` 并推送

## T29：关键事件通知（已完成）

- [x] `Notification` 模型：接收人、事件、订单、类型、标题/正文快照、已读时间；`(recipientId,eventId)` 唯一
- [x] 迁移 `20261111130209_t29_notifications`，dev/test 均应用（dev 共 23 条）
- [x] `recordOrderEvent` 返回事件并在同事务给所有 active ADMIN 批量建通知，`skipDuplicates` 去重
- [x] 13 类事件中文标题/正文快照；重放不新增事件与通知
- [x] `GET /notifications`、`/unread-count`、`POST /:id/read`；接收人只取自会话，跨接收人 404
- [x] 列表 `meta.unreadCount` 与未读计数接口同口径；已读重复调用幂等
- [x] 通知页：全部/仅未读、分页、未读 Badge、订单链接、标为已读
- [x] 4 项集成测试：13 事件每人一条、重放不重复、已读幂等 3→2、跨接收人/现场 403
- [x] A27 浏览器证据 13 项通过；`A27-notifications.json`、`T29-notifications-before.png`、`T29-notifications-after.png`
- [x] `tests/reports/T29-notifications.md`；API 合同 v1.2、数据字典 v1.2、功能状态 v3.0
- [x] 全量回归 27 文件 222 项通过；`verify.cmd` PASS

## T28：订单 xlsx 导出（已完成）

- [x] `GET /api/v1/exports/orders`（ ADMIN）：`search/status` 复用订单列表过滤，一次读取全部匹配订单，不分页
- [x] ExcelJS 生成“订单列表”工作表：12 列、冻结表头、自动筛选、金额数值单元格与 `#,##0.00`
- [x] 空结果仅保留表头；不写样例或占位业务数据
- [x] 响应 `Content-Disposition`、xlsx MIME、`private, no-store`、`nosniff`；未知导出类型 404
- [x] 订单列表新增“导出 xlsx”按钮，按当前搜索/状态导出，不携带分页
- [x] 6 项集成测试：字段/金额/行数、列表合计一致、状态过滤、空表、未知类型、权限
- [x] A26 证据：33 张订单/¥40,125.00 与列表一致；已完成筛选 6 行；空搜索仅表头；现场角色 403、匿名 401
- [x] `tests/reports/T28-export.md`；API 合同 v1.1、数据字典 v1.1、功能状态 v2.9
- [x] 全量回归 26 文件 218 项通过；`verify.cmd` PASS

## T27：订单附件（已完成）

- [x] `OrderAttachment` 模型：订单、原始名、UUID 存储键、MIME/扩展名/字节数、上传人、软删除字段与时间；存储键唯一
- [x] 迁移 `20261111120736_t27_order_attachments`，dev/test 均应用（dev 共 22 条）
- [x] 六个 ADMIN 接口：上传、列表、单条元数据、下载、软删除；附件必须属于 URL 订单，跨订单 404
- [x] 上传校验扩展名、声明 MIME 与 Magic bytes；XLSX 额外检查 ZIP 内工作簿条目；默认上限 5 MiB
- [x] 原始文件名 NFC/长度/路径穿越/分隔符/控制字符校验；存储键为 UUID，磁盘路径不暴露
- [x] 文件先落盘再写元数据/审计，事务失败回滚并删除文件；删除只写软删除与审计，物理文件保留
- [x] `app.ts` multipart `preservePath: true`，确保穿越文件名不会被底层归一化
- [x] 7 项集成测试：上传/列表/下载字节/审计、三种合法类型、伪装拒绝、穿越/超限、现场角色/跨订单、软删除、未知订单/匿名
- [x] 订单详情附件卡片：上传、列表、下载、软删除；`postForm` 支持 multipart
- [x] A24 浏览器证据 11 项通过；截图 `T27-order-attachments.png`、`T27-attachment-rejected.png`；`A24-browser.json` 为 PASS
- [x] `tests/reports/T27-attachments.md`；API 合同 v1.0、数据字典 v1.0、功能状态 v2.8
- [x] 全量回归 25 文件 212 项通过；`verify.cmd` PASS

## T26：订单利润（已完成）

- [x] `backend/src/orders/profit.ts`：整数分聚合，毛利率按基点计算，零销售不产生 NaN，负毛利不归零
- [x] `GET /api/v1/orders/:id/profit`（ADMIN）：销售额/采购成本/生产成本/毛利/毛利率、计算时间、免责声明与三项 basis
- [x] 采购按实际采购量、生产按有效报工计入；不按订单量分摊，不改库存、不生成会计凭证
- [x] 7 项测试：A22 精确值、1 分整数、零销售、负毛利、全字段与 basis、零成本订单、权限/404
- [x] 订单详情利润卡片（销售额/采购成本/生产成本/订单毛利/毛利率/计算时间）与免责声明
- [x] A22 浏览器证据 9 项通过；截图 `tests/reports/evidence/T26-order-profit.png`；`A22-browser.json` 为 PASS
- [x] `tests/reports/T26-profit.md`；API 合同 v0.9、数据字典 v0.9、功能状态 v2.7
- [x] 全量回归 23 文件 205 项通过；`verify.cmd` PASS

## T25：幂等与并发可靠性（已完成）

- [x] 新增 `backend/tests/integration/reliability.test.ts`，真实 HTTP + PostgreSQL，无业务 mock
- [x] 20 轮并发 `-7/-7`：每轮一成功一 409，终值 3，仅一笔成功扣减流水
- [x] 20 轮成品并发首建 `+1/+1`：每轮仅一个身份，终值 2，两笔流水
- [x] 10 轮同键并发：只执行一次，一条幂等记录，数量只增加一次
- [x] A32：`InventoryLog` 触发器注入数据库异常，库存/流水/审计/幂等一并回滚；恢复后同键重试成功
- [x] `backend/package.json` 增加 `test:reliability`
- [x] 全量回归 22 文件 198 项通过（107.35s）
- [x] `tests/reports/T25-reliability.md`；功能状态 R25 更新

## T24：手工库存（已完成）

- [x] `PartInventory`（partId 唯一）、`ProductInventory`（productKey 唯一）、`InventoryLog`（追加流水）模型与关系
- [x] 迁移 `20261108072401_t24_inventory`、`20261108072412_t24_inventory_checks`；dev/test 均应用（dev 共 21 条）
- [x] 非负、delta 非零、`before + delta = after`、单一 owner、原因非空的 CHECK 约束
- [x] 六个 ADMIN 接口：配件/成品列表、配件/成品调整、配件/成品流水
- [x] 调整全部带 `Idempotency-Key`；同键同体重放、异体 409；首次负向 `STOCK_NOT_FOUND`，不足 `STOCK_INSUFFICIENT`
- [x] 已有行条件 UPDATE + 首建 `INSERT ... ON CONFLICT DO UPDATE`；库存、流水、审计、幂等同事务
- [x] 8 项集成测试：列表/搜索、首建、负向、扣减不足、幂等、并发 -7、成品并发首建、权限与流水
- [x] 管理端 `/admin/inventory`：配件/成品切换、搜索、调整 Modal、流水 Drawer、手工维护提示
- [x] A18 浏览器证据 14 项通过；截图 3 张；`A18-browser.json` 为 PASS；A19/A20 由集成测试覆盖
- [x] `tests/reports/T24-inventory.md`；API 合同 v0.8、数据字典 v0.8、功能状态 v2.6

## T23：四个现场队列（已完成）

- [x] 物流到货队列：采购单状态 + 明细剩余量过滤，足量后移除
- [x] 物流发货队列：订单 `SHIPPING` + 可发剩余，足量完成后移除
- [x] 生产“我的任务/最近完工”：本部门 + 任务状态过滤，跨部门不可见
- [x] 品控待检队列：`PENDING_QC` 且未录入结果，录入后移除
- [x] 包装队列：`PACKING` + 可包剩余，足量后移除
- [x] 五个队列端点的角色权限与空态由集成测试覆盖（arrivals/shipments/production/inspections/packings）
- [x] 页面只使用服务端结构化状态与数量渲染，不解析中文标签
- [x] 队列截图证据齐全（T17/T18/T19/T20/T21）
- [x] 记录 `tests/reports/T23-queues.md`

## T22：状态投影、事件与 A23（已完成）

- [x] `OrderEvent`（订单、类型、操作者/角色、资源类型/ID、数量、前后状态、metadata、时间）模型与两个索引
- [x] 迁移 `20261108062538_t22_order_events`，dev/test 均应用（共 19 条）
- [x] `backend/src/orders/state.ts`：`ORDER_ACTIONS`、`OrderAggregates`、`deriveAllowedActions`、`ALLOWED_TRANSITIONS`、`assertTransition`（409 `INVALID_STATUS_TRANSITION`）
- [x] `backend/src/orders/events.ts`：13 类事件常量与 `recordOrderEvent(tx, input)`，与业务写入同事务
- [x] 采购/到货/生产/质检/包装/发货六个路由全部补事件，记录真实资源 ID、操作者与状态迁移
- [x] operation-summary 改用后端集中策略，前端不再自行推断 allowedActions
- [x] `GET /api/v1/orders/:id/timeline`：管理员专用，返回订单摘要、事件流与九阶段投影
- [x] `backend/src/orders/timeline.ts`：九阶段投影，电镀恒为 `NOT_APPLICABLE`，无伪事件
- [x] `PATCH /api/v1/orders/:id` 明确拒绝通用状态修改：409 `STATUS_CHANGE_NOT_ALLOWED`
- [x] 管理员订单详情新增 `OrderTimeline`：Steps 九阶段 + 事件 Timeline，显示原始 type、资源、操作者、时间
- [x] 5 项时间线集成测试；全量 **20 文件 186 项通过**；typecheck、frontend build 通过
- [x] A23 浏览器/HTTP 13 项通过：13 事件顺序、九阶段、电镀 N/A、无伪事件、PATCH 409、标签改名不改投影
- [x] 截图 `T22-order-timeline.png`、`T22-order-timeline-events.png`；机器结果 `A23-browser.json`
- [x] `docs/api-contract.md` v0.7、`docs/data-dictionary.md` v0.7、`docs/feature-status.md` v2.5
- [x] 记录 `tests/reports/T22-timeline.md`、`tests/reports/A23.md`

验收标准：

- [x] 正常流程后事件 type、资源 ID、操作者与时间均与实际业务记录一致。
- [x] 无电镀订单显示“不适用”，事件流中不出现电镀伪事件。
- [x] 修改前端本地中文标签不改变阶段投影与 allowedActions。
- [x] 管理员直接 PATCH 状态返回 409，状态保持不变；普通角色访问时间线 403。
- [x] 摘要状态不替代业务事实：事件来自事务内写入，不由前端或 fixture 补齐。

## T21：发货闸门与 A15（已完成）

- [x] `Shipment`（订单/明细、数量、备注、操作者、发货时间）模型与索引
- [x] 迁移 `20261108054535_t21_shipments` 与 CHECK `20261108054700_t21_shipment_checks`，dev/test 均应用（共 18 条）
- [x] 管理员触发发货：`PACKING → SHIPPING`，可发量必须大于 0，重复触发 409
- [x] 物流发货：仅 `SHIPPING`、幂等键必填、事务锁订单行、可发量取“已包装未发”与“应交未发”较小值、超量 409
- [x] 足量发货后订单自动 `COMPLETED`，写 `shipment.create` 与 `order.complete` 审计
- [x] 发货汇总、记录查询、现场待发货队列
- [x] operation-summary 的 `perItem.shipped` 与 `TRIGGER_SHIPMENT` 动作
- [x] 管理员订单详情“发货”段；物流现场 `/tablet/logistics/shipping` 队列、弹窗、未知结果同键重试
- [x] 9 项发货集成测试；全量 **19 文件 181 项通过**；typecheck、frontend build 通过
- [x] A15 浏览器 12 项通过：未触发拒绝、触发、发货 100、自动完成、同键重放、完成后 409、队列移除
- [x] 数据库核对 `1|3|COMPLETED|100`（发货记录 1 行、三类审计 3 行、订单 COMPLETED、累计 100）
- [x] 截图 `T21-admin-triggered.png`、`T21-shipping-queue.png`、`T21-shipping-modal.png`、`T21-shipping-success.png`、`T21-order-completed.png`
- [x] `docs/api-contract.md` v0.6、`docs/data-dictionary.md` v0.6
- [x] 记录 `tests/reports/T21-shipment.md`、`tests/reports/A15.md`

验收标准：

- [x] 管理员触发后物流才能发货；未触发返回明确 409。
- [x] 一次发货 100 件后订单自动完成，后台与现场累计一致。
- [x] 同键重试返回同一发货记录，不重复累计。
- [x] 完成后用新键继续发货被拒绝；订单离开待发货队列。
- [x] 可发量同时不超过“已包装未发货”和“应交未发货”。

## T20：包装闸门与 A14（已完成）

- [x] `PackingRecord`（订单/明细、数量、备注、操作者、包装时间）模型与索引
- [x] 迁移 `20261108051646_t20_packing` 与 CHECK `20261108051800_t20_packing_checks`，dev/test 均应用（共 16 条）
- [x] 管理员下发包装：`QC_DONE → PACKING`，放行量必须大于 0，重复下发 409
- [x] 包装登记：仅包装角色、幂等键必填、事务锁订单行、累计不得超过放行量、超量 409
- [x] 包装汇总、记录查询、现场待包装队列
- [x] operation-summary 的 `perItem.packed` 与 `DISPATCH_PACKING` 动作
- [x] 管理员订单详情“包装”段；包装现场 `/tablet/packing` 队列、弹窗、未知结果同键重试
- [x] 9 项包装集成测试；全量 **18 文件 172 项通过**；typecheck、frontend build 通过
- [x] A14 浏览器 13 项通过：下发前拒绝、下发、包装 100、再包 1 件 409、未放行不增加可包装量
- [x] 数据库核对 `1|1|PACKING|100`（记录 1 行、审计 1 行、订单 PACKING、累计 100）
- [x] 截图 `T20-admin-ready.png`、`T20-admin-dispatched.png`、`T20-packing-queue.png`、`T20-packing-modal.png`、`T20-packing-success.png`、`T20-packing-done.png`
- [x] `tests/reports/A14.md`、`tests/reports/T20-packing.md`；API 契约、数据字典、feature-status、README

验收标准：
- [x] 放行 100 后可一次包装 100，后台与现场累计一致。
- [x] 再包装 1 件返回 409，累计保持 100。
- [x] 未下发包装时登记被拒绝。
- [x] 未放行质检不增加可包装量，不能下发包装。
- [x] 角色越权（管理员读队列、品控读队列等）返回 403。

## T19：质检录入与管理员放行

- [x] `Inspection`（订单/生产任务唯一、数量、已放行量、状态、决策、操作者）与 `InspectionResult`（检验/合格/不合格）模型
- [x] 迁移 `20261107053158_t19_inspections` 与 CHECK `20261107053300_t19_inspection_checks`，dev/test 均应用（共 14 条）
- [x] `POST /api/v1/orders/:orderId/inspections`：管理员下发；生产任务必须完工且反馈累计等于任务量
- [x] `POST /api/v1/inspections/:id/results`：品控录入；合格+不合格=检验量，保存后 `RECORDED` 但 `passedQuantity` 仍为 0
- [x] `POST /api/v1/inspections/:id/decision`：管理员仅 PASS；全合格才写放行量并转订单 `QC_DONE`
- [x] M 版明确拒绝不合格、REWORK、SCRAP；重复下发/重复录入/未录入先决策/重复 PASS 均有确定错误码或幂等结果
- [x] operation-summary 的 `perItem.passed` 与 `DISPATCH_QC`/`DECIDE_QC` 动作
- [x] 管理员订单详情“质检”段、下发入口、PASS 按钮；品控 `/tablet/qc` 待检卡片与录入 Modal
- [x] 11 项质检集成测试；全量 **17 文件 163 项通过**；typecheck、frontend build 通过
- [x] A12 浏览器 11 项通过：下发→品控录入（先触发数量不等校验）→放行前 `passed=0`→管理员 PASS→`passed=100`、订单 `QC_DONE`→重复 PASS 仍 100
- [x] 截图 `T19-admin-dispatch.png`、`T19-qc-recorded.png`、`T19-admin-pending-pass.png`、`T19-admin-passed.png`；机器结果 `A12-browser.json`
- [x] 数据库核对 `1|2|PASSED|100`（结果 1 行、审计 2 行、已放行 100）
- [x] `tests/reports/A12.md`、`tests/reports/T19-inspections.md`；API 契约、数据字典、feature-status、README

验收标准：
- [x] 品控录入 100 合格后，未 PASS 前可包装量为 0。
- [x] 管理员 PASS 后放行 100，可包装量为 100；重复 PASS 不重复增加。
- [x] 检验量≠合格+不合格、超可检量、不合格>0 均被拒绝且不改变状态。
- [x] 角色越权（包装/生产/品控决策）返回 403。

## 最近完成 T12：订单模型与展示号

- [x] `Order`：UUID 主键、唯一 `orderNo`、客户快照（编码/名称/联系人/电话）、交期、状态、创建人
- [x] `OrderItem`：稳定 itemId、产品编码/名称/规格快照、正整数数量、整数分单价
- [x] `SequenceCounter`：按北京自然日分配 `ORD-YYYYMMDD-0001`，事务内 UPSERT 锁行
- [x] 数据库 CHECK：`quantity > 0`、`unitPriceCents >= 0`；客户/配件被引用时禁止物理删除
- [x] 迁移 `20261106042406_t12_orders`、`20261106042500_t12_order_checks` 已应用 dev/test
- [x] 5 项模型集成测试 + 3 项单号单元测试；全量 12 文件 108 项通过
- [x] `docs/data-dictionary.md` v0.2、`tests/reports/T12-order-model.md`

验收标准：
- [x] 12 个并发事务创建订单，展示号唯一且连续（0001–0012）。
- [x] 客户/配件改名后，既有订单仍读回建单时快照。
- [x] 数量 0/-1、单价 -1 无法绕过数据库约束写入。
- [x] 被订单引用的客户、配件不能物理删除。
- [ ] HTTP 建单/列表/详情与前端页面待 T13/T14。

## 最近完成 T13：订单建单与读取 API

- [x] `POST /api/v1/orders`：客户/产品有效性校验、单产品明细、北京自然日交期、事务内分配展示号与写审计
- [x] 校验数量正整数、单价非负整数分；非法请求 400 且订单/明细均不增长
- [x] `GET /api/v1/orders`：分页、状态筛选、单号/客户编码/客户名称搜索，固定 `createdAt desc, id desc`
- [x] `GET /api/v1/orders/:id`：完整快照、明细与创建人；不存在 404
- [x] `GET /api/v1/orders/:id/operation-summary`：逐明细 ordered/purchased/arrived/produced/passed/packed/shipped 与 allowedActions（采购/生产累计暂为 0）
- [x] 9 项真实 HTTP 集成测试（含匿名 401、QC 403、并发建单单号唯一）；全量 13 文件 117 项通过
- [x] `docs/api-contract.md` 订单章节、`tests/reports/T13-order-api.md`

验收标准：
- [x] 单产品 100 件、单价 12.50 返回 201，销售额 125000 分。
- [x] 数量 0/-1/1.5、单价 -1/1.5、多明细、无效日期均返回 400，订单数保持 0。
- [x] 列表分页两页合并无重复/遗漏，搜索与状态筛选生效。
- [x] 详情含客户/产品快照，operation-summary 返回稳定结构。
- [ ] 建单页面与 A04 浏览器证据待 T14。

## 最近完成 T14：订单页面与 A04
- [x] `/admin/orders` 列表：单号/客户/交期/状态/金额、分页 10/20/50、搜索与状态筛选、刷新
- [x] `/admin/orders/new` 建单：客户/产品下拉、数量、单价元、交期、备注；金额实时预览按整数分计算
- [x] 提交 `POST /api/v1/orders`（单明细 `items[]`），成功后跳详情并 invalidate 列表
- [x] `/admin/orders/:id` 详情：订单号/状态/交期/客户快照/创建人/明细/总额，支持刷新
- [x] `frontend/src/lib/money.ts` 元转分/分转元；修复 `formatCents` 与 Intl 小数位叠加导致的 `¥1,250.00.00`
- [x] 生产预览 + 无头 Edge 真实浏览器 10 项通过：管理员登录、选客户/产品、预览 1250.00、提交、快照、单号、列表、刷新、API 读回
- [x] 独立 Edge 用户目录（无共享 Cookie/缓存）重新登录并读回同一订单，截图 T14-order-readback.png
- [x] 截图 `tests/reports/evidence/T14-order-create.png`、`T14-order-detail.png`、`T14-order-list.png`
- [x] `frontend build`（3169 modules）与 typecheck 通过；`tests/reports/T14-order-pages.md`

验收标准：
- [x] 100 件 × ¥12.50 预览与提交后均为 ¥1,250.00（125000 分）。
- [x] 提交后详情显示客户/产品快照，刷新、独立 Cookie 会话 API 与第二浏览器均读回一致。
- [x] 非法数量/价格由 API 拒绝且不落单（T13 集成测试覆盖）。

## 最近完成 T18：生产下发/报工与 A10

- [x] `ProductionOrder`/`ProductionFeedback` 模型：订单明细唯一、部门/产品/来源配件快照、整数分工艺价、`unitPriceVisible` 开关、PENDING/IN_PROGRESS/COMPLETED
- [x] 迁移 `20261107050124_t18_production` 与 CHECK `20261107050300_t18_production_checks`（任务/反馈数量 > 0、工艺价 >= 0）已应用 dev/test
- [x] `POST/GET /api/v1/orders/:orderId/production-orders`、`GET /api/v1/production-orders/:id`、`POST/GET .../feedbacks`、`GET /api/v1/tablet/production/my-tasks`、`.../order-history`
- [x] 下发前置：采购全部到货、数量等于订单量、生产部门启用、来源配件属于本订单；重复下发 409；订单转 `IN_PRODUCTION`
- [x] 报工：部门隔离、行锁 + `runIdempotent`、累计不得超过任务量、完工后拒绝；部分转 `IN_PROGRESS`、满量转 `COMPLETED`；写 `production.feedback` 审计
- [x] operation-summary 的 `produced` 接入反馈累计，采购到齐且无任务时返回 `DISPATCH_PRODUCTION`
- [x] 管理员订单详情“生产”段与下发 Modal；现场 `/tablet/production` 任务卡片与报工 Modal（未知结果可同键重试）
- [x] 10 项生产集成测试通过；全量 16 文件 152 项通过；前端 build 3172 modules、typecheck 通过
- [x] A10 浏览器 12/12：`ORD-20261107-0010` 任务 100 件，PRO-A 报工 100 后显示 100/100；单价 ¥1.20 可见；超量/完工后再报 409；PRO-B 读/写均 403
- [x] DB：任务 `7838ac9e-c407-4ad5-b3bd-c4dee6aee453` 反馈 1 行、审计 1 行、状态 COMPLETED、累计 100
- [x] 截图：`tests/reports/evidence/T18-order-production.png`、`T18-production-task.png`、`T18-production-success.png`、`T18-production-history.png`
- [x] 文档：API 契约生产章节、数据字典生产表、feature-status R07/R08、README、`tests/reports/A10.md`、`tests/reports/T18-production.md`

验收标准：
- [x] PRO-A 完成任务并刷新后有效完成量为 100/100；同键重试不重复累计。
- [x] 超量/完工后继续报工被 409 拒绝，数据库不新增反馈。
- [x] PRO-B 读不到也无法反馈 PRO-A 的任务；管理员可读。
- [x] 关闭 `unitPriceVisible` 时生产端不显示工艺单价（接口裁剪 + 页面“不公开”）。

## 最近完成 T17：到货页面与未知结果恢复

- [x] `GET /api/v1/arrivals/pending`：管理员/物流可读，仅返回未到齐采购明细，含采购单/订单/供应商/配件/数量快照
- [x] `GET /api/v1/arrivals/by-key/:key`：按幂等键查询，COMPLETED 200、IN_PROGRESS 202、不可见 404 `IDEMPOTENCY_NOT_FOUND`
- [x] 物流现场页 `/tablet/logistics`：待收货卡片、登记 Modal、采购量/已到/剩余展示，提交携带 5 秒超时与 `Idempotency-Key`
- [x] 幂等键保存在 `sessionStorage`（`factory:arrival-attempt:<purchaseItemId>`），刷新后可恢复未确认请求
- [x] 超时/网络中断/冲突进入“结果未知，请勿新建另一笔”，提供“查询结果”和“同键重试”，成功后显示累计
- [x] 3 项新增集成测试（pending 可见性、by-key 200/202/404、QC 403），到货测试 15/15；全量 15 文件 139 项通过
- [x] A07 浏览器证据（`tests/reports/A07.md`）：CDP 扣住响应 6.5 秒制造超时，第一单选“查询结果”、第二单选“同键重试”，各 DB 仅 1 行；PRO-A 403；两单离开待收货
- [x] 截图：`tests/reports/evidence/T17-arrival-pending.png`、`T17-arrival-unknown.png`、`T17-arrival-success.png`
- [x] 文档：API 契约（pending/by-key）、feature-status R05/R24、README、T17 报告

验收标准：
- [x] 超时后页面明确提示结果未知，且不鼓励新建另一笔。
- [x] 查询或同键重试都能回到同一条到货记录，累计不翻倍。
- [x] 物流可写、生产/品控不可写，管理员可查。

## 最近完成 T16：到货 API 与幂等

- [x] `Arrival` 模型：`purchaseItemId`、正整数 `quantity`、`arrivedAt`、`remark`、`createdById`、`createdAt`；FK 为 RESTRICT，保留到货历史
- [x] 迁移 `20261106142708_t16_arrivals` 与 CHECK `20261106143000_t16_arrival_checks` 已应用 dev/test
- [x] `POST /api/v1/purchase-items/:purchaseItemId/arrivals`：仅物流角色；必须携带 `Idempotency-Key`
- [x] 累计 `SUM(arrivals.quantity) <= PurchaseItem.quantity`；超量 409 `ARRIVAL_EXCEEDS_PURCHASE`，details 含采购量/已到/本次/剩余
- [x] 行锁 `SELECT ... FOR UPDATE` 串行化同一采购明细的并发到货；不同键争抢余量时只成功一个
- [x] 同键同体重放返回原记录与 201，响应头 `Idempotency-Replayed: true`；同键异体 409 `IDEMPOTENCY_KEY_REUSED`
- [x] 完整到货采购单转 `ARRIVED`，部分到货 `PARTIALLY_ARRIVED`；订单仍为 `PURCHASING`（生产下发在 T18）
- [x] `GET /api/v1/purchase-items/:purchaseItemId/arrivals`：管理员/物流可查，返回累计与逐条记录
- [x] 采购详情返回每行 `arrivedQuantity`/`remainingQuantity`；operation-summary 的 `arrived` 来自到货表，未到齐时 `allowedActions=['RECEIVE_PURCHASE']`
- [x] 12 项到货集成测试（401/403、缺键、全到、重放、异体、并发同键、不同键争抢、超量、部分到货、满量后再到、参数、404、历史），全量 **15 文件 139 项通过**
- [x] A07 HTTP 证据：`tests/reports/evidence/A07-http.json`，LOG 键 K 到货 100，重试两次同 ID，累计 100，DB 仅 1 行；PRO-A 403，0/-1 400
- [x] 文档：`tests/reports/T16-arrivals.md`、API 契约、数据字典、feature-status、README

验收标准：
- [x] 物流登记 100 件后累计 100；同键同体重试不新增记录、累计不翻倍。
- [x] 无权角色与非法数量被拒绝，且不写业务行。
- [x] 超量/并发争抢被拒绝，数据库只保留成功的一条（或部分到货的合法累计）。

## 最近完成 T15：采购单与 A06

- [x] `PurchaseOrder`：`purchaseNo`、`orderId @unique`（一单一采购）、供应商编码/名称/联系人/电话快照、状态、创建人
- [x] `PurchaseItem`：`orderItemId`、采购配件与编码/名称/规格/单位快照、正整数数量、整数分单价
- [x] 迁移 `20261106140234_t15_purchases` 与 CHECK `20261106141000_t15_purchase_checks` 已应用 dev/test
- [x] `POST/GET /api/v1/orders/:orderId/purchase-orders`、`GET /api/v1/purchase-orders/:id`，管理员专属
- [x] 手选有效供应商与配件；跨订单 `orderItemId` 返回 400 `ORDER_ITEM_NOT_IN_ORDER` 且事务无残留
- [x] 采购成功订单转 `PURCHASING`，operation-summary 的 `purchased` 来自采购单
- [x] 前端 `/admin/orders/:orderId/purchase/new`、`/admin/purchase-orders/:id`；订单详情展示采购单链接
- [x] 10 项采购集成测试；全量测试与 typecheck 通过
- [x] 生产预览 + 无头 Edge 16 项通过：登录、未采购、手选供应商/配件、¥252.00 预览、提交、单号、订单关联、供应商/配件快照、刷新、基础数据改名后快照不变、跨订单拒绝且无残留、重复采购阻止
- [x] 截图 `T15-purchase-create.png`、`T15-purchase-detail.png`、`T15-order-with-purchase.png`
- [x] `tests/reports/T15-purchase.md`、`docs/api-contract.md` 采购章节、`docs/data-dictionary.md` 采购表

验收标准：
- [x] 手选供应商/配件建采购单，采购成本 100 × ¥2.52 = ¥252.00，订单关联正确。
- [x] 混入另一订单 itemId 返回 400，采购单与子项均未创建。
- [x] 修改供应商/配件名称后，旧采购单仍显示建单快照。
- [x] 同一订单重复建采购单被拒绝（前端阻止 + 后端 409）。



- [x] `/admin/master-data` 五个 Tab：客户、供应商、配件、部门、员工
- [x] 列表分页、搜索（300ms 防抖）、显示已停用、刷新
- [x] 新增/编辑 Modal，字段校验与 API 业务错误就地展示
- [x] 停用 Popconfirm，成功提示“历史数据仍保留”；部门有引用时展示 409 文案
- [x] 员工表单从 `/api/v1/departments?pageSize=100` 加载在职部门下拉
- [x] 已停用行只读，不再提供编辑/停用操作
- [x] 生产预览 + 无头 Edge 真实浏览器检查 9 项全通过，截图 4 张
- [x] `pnpm -r typecheck`、`frontend build`、`verify.cmd` 通过
- [x] 记录 `tests/reports/T11-master-data.md`

验收标准：
- [x] 管理员能通过页面创建客户/供应商/员工，重复编码显示明确冲突。
- [x] 停用供应商后默认列表隐藏，勾选“显示已停用”后重新出现。
- [x] 有员工或账号的部门不能停用，页面显示后端 409 原因。
- [x] 员工创建时必须选择在职部门，下拉不出现已停用部门。
- [x] A03 的“旧订单仍显示客户名称快照”“新建采购选不到已停用供应商”已在 T14/T15 覆盖：订单详情读回快照、采购供应商下拉只列在职。

## 已完成 T10：主数据 API

- [x] `Customer` / `Supplier` / `Part` 模型，部门与员工增加 `deletedAt` 软停用字段
- [x] 唯一约束：客户/供应商 `code`、`name`；配件 `code`、`(name, spec)`；部门 `code`、`name`；员工 `employeeNo`
- [x] `/api/v1/customers|suppliers|parts|departments|employees` 的 GET 列表、GET 单条、POST、PATCH、DELETE
- [x] 列表分页 `page`/`pageSize`（上限 100）、`search`、`includeInactive`、员工 `departmentId`，固定 `createdAt desc, id desc`
- [x] DELETE 一律软停用，重复调用幂等；被引用的部门停用返回 409；不提供物理删除
- [x] 创建/修改/停用写审计（同一事务，含 before/after 快照）
- [x] 重复编码/名称映射为明确的 409 业务码；输入校验与 UUID 校验
- [x] 主数据接口仅管理员可访问，匿名 401、其他角色 403
- [x] 18 项真实 HTTP 集成测试；全量 10 文件 100 项通过
- [x] `docs/api-contract.md` v0.2、`docs/data-dictionary.md` v0.1
- [x] 记录 `tests/reports/T10-master-data.md`

验收标准：
- [x] 管理员能创建、查询、修改、停用五类主数据；停用后默认列表不显示，历史仍可按 ID 读取。
- [x] 重复编码/名称返回 409，错误体含稳定业务码，不泄露 SQL。
- [x] 部门仍有员工或账号时不能停用，错误说明引用数量。
- [x] 非管理员无法读写主数据。
- [ ] A03 端到端“停用不毁历史”待 T12 订单快照完成后验证（T11 页面 + 订单）。

## 已完成 T09：登录页与角色入口

- [x] `/login` 品牌页 + 邮箱/密码校验 + 错误提示 + 登录 loading
- [x] 五个演示账号一键填充（不自动提交），密码 `Factory123!`
- [x] 按角色跳转：管理员 `/admin`，现场四角色各自 `/tablet/*`
- [x] `RequireAuth` / `RequireRole` / `RoleHomeRedirect`：匿名回登录、越权重定向、保留来源路径
- [x] 登录成功清除旧查询缓存，退出清空全部缓存并撤销服务端会话
- [x] 管理端与现场端显示姓名、角色、部门，退出按钮
- [x] 现场端底部菜单按角色过滤；管理员可见全部
- [x] Edge headless + 生产预览完成 14 项真实浏览器检查，截图留存
- [x] `pnpm -r typecheck` 通过；`frontend build` 通过；`verify.cmd` PASS=12 FAIL=0 SKIP=0
- [x] 记录 `tests/reports/T09-frontend-auth.md`

验收标准：
- [x] 正确账号登录后进入角色首页，不显示其他角色的导航。
- [x] 直接输入越权 URL 被送回自己的首页。
- [x] 刷新后仍保持登录，退出后受保护页面立即不可访问。
- [x] 登录页失败时有可读错误，不出现空白页或堆栈。

## 已完成 T08：授权守卫与字段可见性

- [x] `backend/src/auth/guards.ts`：`authenticate`、`requireRole(...roles)`、`requireDepartmentScope(param)`、`assertDepartmentAccess`、`canAccessDepartment`
- [x] 守卫自行解析会话；无效会话 401，角色/部门不符 403
- [x] 身份只来自 `factory_session`：忽略 `x-role`、`x-user-id` 和请求体 `actorId`
- [x] `backend/src/auth/projection.ts`：allowlist 投影、列表投影、嵌套成本字段断言、`projectForRole`
- [x] 真实 HTTP 权限测试 17 项 + 投影单元测试 10 项；全量 9 文件 82 项通过
- [x] `docs/permissions.md` 权限矩阵与实现映射；`tests/reports/T08-authorization.md`
