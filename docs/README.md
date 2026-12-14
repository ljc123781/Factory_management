# 文档索引

版本：v2.1 ｜ 更新：2026-12-14 ｜ 阶段：T36 + M 验收补强、响应式证据与文档复核

| 文档 | 内容 | 版本/状态 |
| --- | --- | --- |
| [../PRD-factory.md](../PRD-factory.md) | 产品目标、角色、端到端流程、业务规则、M/F 边界、验收与限制 | v1.0（T35） |
| [feature-status.md](feature-status.md) | R01–R27 的 M 实际完成度与证据；F 未选做 | v3.9（M 验收补强） |
| [需求追溯表.csv](需求追溯表.csv) | 需求 → M/F → 接口 → 表 → 实现 → 测试/证据 → 状态/限制 | T35 定稿 |
| [api-contract.md](api-contract.md) | 接口合同（方法、权限、Schema、错误码、幂等、限流与安全响应头） | v1.6（T32 + 安全复核） |
| [data-dictionary.md](data-dictionary.md) | 数据模型、约束、索引、派生口径、迁移 | v1.5（T32） |
| [permissions.md](permissions.md) | 五角色资源/字段/文件权限矩阵 | v1.1（T08 基线；T17–T36 复核） |
| [operations.md](operations.md) | 启停、日志、迁移、受控 seed、备份恢复、回退风险、排错 | T36 + 回退说明 |
| [ai-log.md](ai-log.md) | 5 个真实 AI 协作案例（问题、建议、判断、失败、复测） | v1.0（T35） |
| [demo-script.md](demo-script.md) | 12–15 分钟演示顺序、预期数字、失败回退与不可声称能力 | v1.0（T36） |
| [../SUBMISSION.md](../SUBMISSION.md) | 提交范围、快速开始、验证、证据、限制、许可与 AI 使用 | M final |
| [../README.md](../README.md) | 安装、启动、演示账号、验证命令、已知限制 | T36 更新 |
| [../AGENTS.md](../AGENTS.md) | 仓库协作与交付规则 | 持续有效 |
| [../CONSTRAINTS.md](../CONSTRAINTS.md) | 硬约束与验收边界 | 持续有效 |
| [../tasks/plan.md](../tasks/plan.md) | 27 天计划与任务映射 | 持续更新 |
| [../tasks/todo.md](../tasks/todo.md) | 逐任务实际进度 | T36 + M 验收补强 |

## 证据目录

- `tests/reports/`：按任务/验收项编号的报告（T01–T36、M 验收补强、A04–A35 等）。
- `tests/reports/evidence/`：浏览器 JSON、截图、导出样本、恢复结果与演练脚本。

## 阅读顺序

1. 根目录 [README.md](../README.md)：安装、启动、演示账号、验证。
2. [PRD-factory.md](../PRD-factory.md)：系统要解决什么、角色与规则、明确不做什么。
3. [需求追溯表.csv](需求追溯表.csv)：随机抽一条 R，按行追到实现、测试与证据。
4. [feature-status.md](feature-status.md)：实际完成度；部分实现/不适用均如实标注。
5. [api-contract.md](api-contract.md) 与 [data-dictionary.md](data-dictionary.md)：接口与数据结构。
6. [operations.md](operations.md)：运行、排错、备份恢复。

> 未实现的 F 能力不会提前列为完成；R24 的浏览器本地草稿边界在 PRD、feature-status、追溯表与 SUBMISSION 中保持同一口径。
