# T35 文档定稿与 A35 审计

日期：2026-11-15 ｜ 对应需求：R27 ｜ 验收：A35

## 目标

把“代码能跑”整理成“可安装、可演示、可追溯、可审计”的交付文档：PRD 说明产品边界，需求追溯表把 R01–R27 映射到实现与证据，AI 记录说明人机分工，README/文档索引提供真实入口，feature-status 如实标注完成度与限制。

## 交付物

| 文件 | 变化 |
| --- | --- |
| `PRD-factory.md` | 新增：目标、五角色、端到端流程、金额/数量/幂等/审计规则、R01–R27 M 范围、F 不做项、限制与验收 |
| `docs/需求追溯表.csv` | 新增：27 行 × 10 列，含 M/F、验收、实现、接口、表、测试/证据、状态、限制 |
| `docs/ai-log.md` | 新增：5 个真实案例，均记录 AI 建议、人工判断、失败与复测 |
| `docs/feature-status.md` | v3.6：R27 改已实现；R24 保持部分实现并写清边界；阶段 T01–T35 |
| `docs/README.md` | v1.8：真实文档版本、证据目录、阅读顺序；删除未创建的 `state-and-quantity.md`/`traceability.csv` |
| `README.md` | 状态 T01–T35；新增文档导航；修正“生产/包装/发货也有查询入口”的过度表述；已知限制补 R24/T35 |
| `tasks/todo.md` | T35 标完成并新增 T35 小节 |
| `docs/data-dictionary.md` | 标题补“附件”，与已有 OrderAttachment 段一致 |

## A35 检查结果

| 检查 | 结果 | 证据 |
| --- | --- | --- |
| 随机 R 项可追到 PRD/API/表/实现/测试/结果 | PASS | 抽查 R03、R17、R24、R26；`docs/需求追溯表.csv` + `A35-docs.json` spotChecks |
| README 命令真实、版本可核对 | PASS | T34 干净 clone 实测 install/generate/deploy/guarded seed；本次 `verify.cmd` |
| M/F 状态逐项填写，不谎称完成 | PASS | R24 部分实现；R06 不适用；R18 不提供；F 全未选做 |
| 能解释一次 AI 修改 | PASS | `docs/ai-log.md` 5 例，含 2 次 AI 方向错误 |
| PRD/接口/数据/权限/状态文档齐全 | PASS | PRD + docs 索引；api-contract v1.5、data-dictionary v1.5、permissions、operations |
| 文档链接/路径不悬空 | PASS | 自动检查 README/PRD/docs 索引/ai-log/追溯表中的仓库路径，全部存在 |

`tests/reports/evidence/A35-docs.json` 记录 6 项检查与 4 个抽查需求的链路。

## 抽查示例

- **R03 订单**：PRD §5.1/§6 → `docs/api-contract.md` Orders → `Order/OrderItem/SequenceCounter` → `backend/src/routes/orders.ts`、前端订单页 → `orders.test.ts` → `T14-order-pages.md` 与读回截图。
- **R17 附件**：PRD §5.5 → api-contract Attachments → `OrderAttachment` → 上传路由/附件卡片 → `attachments.test.ts` → `A24-browser.json`。
- **R24 弱网**：PRD §9 明确只完成到货闭环 → feature-status 标“部分实现” → 追溯表同样标部分 → `A07-browser.json`；不把幂等键写成“持久待同步队列”。
- **R26 环境交付**：PRD §7/§9 → operations/README → backup/restore/seed → T33 15 项、T34 8 项证据。

## 验证

```text
Import-Csv docs/需求追溯表.csv  -> 27 rows, 10 columns
文档路径检查                    -> all referenced repository paths exist
A35-docs.json                   -> valid JSON, 6 checks PASS
.\scripts\verify.cmd            -> PASS=11 FAIL=0 SKIP=1
```

`verify.cmd` 明细：Node v24.21.0、pnpm 12.4.2、PostgreSQL 55432 ready、dev/test 各 25 条迁移、.env 未跟踪、backend tests PASS（151.25s，测试集与 T34 相同：30 文件 237 项）、typecheck 通过、frontend build 通过、`/api/v1/health` 200、`/api/v1/ready` 200；仅 Vite dev proxy 因未启动 dev server SKIP。

## 限制与取舍

- R24 仍是部分实现：到货有“未知结果—查询/同键重试”闭环；其他写接口有幂等键与统一错误提示，但没有持久草稿/自动同步队列。PRD、feature-status、追溯表、README 四处口径一致。
- 全部 F 未选做，演示不得用“规划中”暗示已交付。
- 文档中的性能/安全结论只引用已跑过的测试或代码约束，不写未经测量的吞吐数字。
- 本次只改文档与文档索引，没有改业务代码；全量回归用于确认文档改动未破坏仓库。

## 复现

```powershell
.\scripts\start-db.cmd
.\scripts\verify.cmd
```

A35 文档审计证据：`tests/reports/evidence/A35-docs.json`。
