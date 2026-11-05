# 文档索引

版本：v1.4（2026-11-05，T10 主数据 API）

| 文档 | 内容 | 状态 |
| --- | --- | --- |
| [feature-status.md](feature-status.md) | R01–R27 的 M 实际完成度 | 持续更新 |
| [api-contract.md](api-contract.md) | 接口合同（方法、权限、Schema、错误、幂等） | v0.2（T10：认证 + 主数据） |
| [data-dictionary.md](data-dictionary.md) | 数据模型、约束、索引、敏感性 | v0.1（T10：身份 + 主数据） |
| `state-and-quantity.md` | 状态迁移、三条数量公式、拒绝条件 | T12 起创建 |
| [permissions.md](permissions.md) | 五角色资源/字段/文件权限矩阵 | v0.1（T08） |
| `operations.md` | 启停、日志、迁移、备份恢复、回退 | T33 前完成 |
| `ai-log.md` | 真实 AI 协作案例（问题、判断、失败、复测） | 持续追加 |
| `traceability.csv` | 需求 → 接口 → 表 → 实现 → 测试 | T35 定稿 |

## 阅读顺序

1. 根目录 `README.md`：如何启动与自检。
2. `tasks/plan.md`、`tasks/todo.md`：范围、排期、实际进度。
3. `docs/feature-status.md`：当前到底做完了什么（以代码与测试为准，不以计划为准）。

> 本文档索引会随实现更新；未创建的文档不会提前列出为“已完成”。
