# T19 质检录入与管理员放行

日期：2026-11-07
范围：R09（M）质检录入 + 管理员 PASS 决策 + A12；F 的返工/报废/阈值/混合处置不做。

## 数据模型

### Inspection

| 字段 | 说明 |
| --- | --- |
| `id` | UUID 主键 |
| `orderId` | 外键 → Order，Restrict |
| `productionOrderId` | 外键 → ProductionOrder，**唯一**；一个生产任务只能下发一次质检 |
| `quantity` | 本次可检数量，正整数；M 版等于生产任务量 |
| `passedQuantity` | 管理员放行后可供给包装的数量，默认 0 |
| `status` | `PENDING` → `RECORDED` → `PASSED` |
| `decision` | `PASS` / `REWORK` / `SCRAP`；M 版只写 PASS |
| `note` / `createdById` / `decidedById` / `decidedAt` | 备注与操作者、决策时间 |
| `createdAt` / `updatedAt` | 时间戳 |

### InspectionResult

| 字段 | 说明 |
| --- | --- |
| `inspectionId` | 外键 → Inspection，**唯一**；一次质检只有一条有效结果 |
| `inspectedQuantity` | 检验量，正整数 |
| `qualifiedQuantity` / `unqualifiedQuantity` | 合格/不合格数量，非负 |
| `note` | 备注，最多 500 字 |
| `recordedById` / `createdAt` | 录入人与时间 |

约束：`qualified + unqualified = inspected`，`inspected <= Inspection.quantity`；由迁移 `20261107053300_t19_inspection_checks` 以 CHECK 落库。

## 接口

| 方法与路径 | 角色 | 行为 |
| --- | --- | --- |
| `POST /api/v1/orders/:orderId/inspections` | ADMIN | 生产全部完成后按任务下发质检；订单转 `PENDING_QC` |
| `GET /api/v1/orders/:orderId/inspections` | ADMIN | 订单的质检记录 |
| `GET /api/v1/inspections/pending` | QC | 待录入质检列表，按创建时间升序 |
| `GET /api/v1/inspections/:id` | ADMIN / QC | 质检详情 |
| `POST /api/v1/inspections/:id/results` | QC | 录入检验量/合格/不合格；保存后 `RECORDED`，但不放行 |
| `POST /api/v1/inspections/:id/decision` | ADMIN | 仅接受 `PASS`；全合格时写 `passedQuantity` 并转 `QC_DONE` |

关键规则：

- 下发要求订单 `IN_PRODUCTION`、生产任务 `COMPLETED` 且反馈累计等于任务量；已有质检返回 `409 INSPECTION_ALREADY_EXISTS`。
- 质检录入必须满足数量恒等式；`unqualified > 0` 返回 `400 UNQUALIFIED_NOT_SUPPORTED`（M 版明确拒绝）。
- 管理员 PASS 前必须已有结果；有不合格时返回 `409 PARTIAL_QUALITY_NOT_SUPPORTED`；REWORK/SCRAP 返回 `400 DECISION_NOT_SUPPORTED`。
- 重复 PASS 返回同一质检记录，`passedQuantity` 不再增加；录入与放行分别写 `inspection.record`、`inspection.pass` 审计。

## 前端

- 管理员订单详情新增“质检”段：下发入口、待录入/待决策/已放行状态、检验结果与“管理员确认放行（PASS）”。
- 品控 `/tablet/qc`：待检卡片与录入 Modal；实时校验“合格 + 不合格 = 检验量”，提交成功后明确提示“等待管理员放行后才可包装”。
- 现场端只显示当前角色入口；价格等字段不涉及本页。

## 测试与验证

- `backend/tests/integration/inspections.test.ts` 11 项：角色 401/403、下发条件、重复下发、输入校验、质检录入、重复录入、PASS 放行、重复 PASS、REWORK/SCRAP 拒绝、跨订单任务、数据库约束。
- 全量后端测试：**17 文件 163 项通过**；`pnpm -r typecheck` 通过。
- `.\scripts\verify.cmd`：**PASS=11 FAIL=0 SKIP=1**（仅 Vite dev 5173 代理 SKIP），dev/test 各 14 条迁移。
- 验证顺序修正：此前 `verify.ps1` 先跑 `tsc --noEmit` 再跑 Vitest，多次出现多个测试文件 `Can't reach database server`；单独跑测试则 163 项全通过。改为先跑后端测试、再跑 typecheck 后稳定通过，脚本内已注明原因。
- `pnpm -C frontend build` 通过（3172 modules，1,261.87 kB / gzip 398.66 kB）。
- A12 浏览器：**11 项检查通过**，见 `tests/reports/A12.md` 与 `tests/reports/evidence/A12-browser.json`。

## 设计决定

- **下发与录入分离**：管理员先创建质检单，品控只对已下发批次录入，避免品控自行决定检验范围。
- **保存不等于放行**：`InspectionResult` 与 `passedQuantity` 分离；只有管理员 PASS 才把合格量写入可包装供给。
- **M 版全合格约束前置**：不合格数大于 0 在录入阶段直接 400，REWORK/SCRAP 在决策阶段 400，UI 同步不展示这些入口，避免“看似支持但无效”。
- **幂等与重复提交**：质检结果唯一约束 + 状态机阻止重复录入；重复 PASS 幂等返回，不重复累加。

## 已知限制

- 不支持不合格、返工、报废、抽检阈值、混合处置（F）。
- 不支持一个生产任务拆成多次质检；M 版一批一次。
- 包装可包装量当前通过 `operation-summary.passed` 暴露，包装扣减与包装页面在 T20 实现。
- 质检录入没有独立的“结果未知”恢复界面；重复提交由 409 与刷新兜底，弱网重试统一在 T22/T25 完善。
