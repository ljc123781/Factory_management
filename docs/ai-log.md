# AI 协作记录

版本：v1.0 ｜ 更新：2026-11-15

本文件记录本项目中使用 AI 辅助的真实案例。每条包含：原始问题、AI 给出的建议、作者的判断、验证过程中出现的失败、最终修改与证据。AI 负责生成候选方案、脚本和文档草稿；是否采纳、如何修改、是否通过验收由作者复核，未用 AI 生成“通过”结论或伪造测试结果。

---

## 案例 1：为什么时间线页面统计出 22 个阶段

**背景**：T22 的 A23 浏览器验收需要证明订单详情只有 9 个阶段。脚本最初用 `document.querySelectorAll('.ant-steps-item')` 统计，得到 22，而截图肉眼只有 9 个阶段。

**AI 建议**：AI 先判断是 Ant Design Steps 在响应式布局下复制了节点，建议改为统计 `.ant-steps-item-title` 或过滤隐藏元素。

**人工判断**：过滤隐藏元素仍不可靠；更稳妥的是让业务组件发出稳定信号，而不是依赖 AntD 内部类名。复查当前组件，阶段使用 `Steps`，事件区使用 `Timeline`，事件节点并不使用 `.ant-steps-item`；当时统计到 22 的具体 DOM 未保留，不能把原因归结为“Timeline 也带该 class”。因此最终改为限定阶段容器，而不是继续依赖全局类名。

**修改与验证**：在 `OrderTimeline.tsx` 的阶段 Steps 上加 `className="order-timeline-stages"`，脚本只统计该容器的**直接子节点**；同时把“修改中文标签后投影不变”的比较也限定在该容器。重跑 A23：`stepCount=9`、`eventCount=13`，13 项全过。

**证据**：`tests/reports/evidence/T22-order-timeline.png`、`A23-browser.json`；失败记录保留在 A23 报告的选择器误判说明中。

**结论**：AI 的“过滤隐藏节点”方向不充分，最终采用“业务语义类名 + 直接子节点”的稳定契约。这是 AI 建议被人工修正的案例。

---

## 案例 2：整页截图里的调整弹窗消失

**背景**：T24 的 A18 浏览器证据需要截取库存“调整”弹窗。脚本用 CDP `Page.captureScreenshot` 并设置 `captureBeyondViewport: true`，结果截图只有页面和遮罩，弹窗不见了，但 DOM 断言 `adjustModalVisible` 仍为 true。

**AI 建议**：AI 认为弹窗被 CSS `position: fixed` 固定在视口，整页截图扩展画布后固定元素落到视口外；建议改为视口截图，或在截图前把弹窗改为绝对定位。

**人工判断**：修改业务 CSS 会为了证据污染实现，不可取；先采用视口截图，并滚动到页面顶部。这样既保留真实布局，也能让弹窗出现在画面中。

**修改与验证**：`t24-ui.mjs` 的截图函数增加 `beyond` 参数，调整弹窗使用 `captureBeyondViewport: false`；A18 后续重写为真实提交 `+1` 并通过 API 核对流水。最终 A18 14 项全过。

**证据**：`tests/reports/evidence/T24-inventory-adjust.png`；后续 A18 证据 `A18-browser.json`。

**结论**：AI 对固定定位与整页截图冲突的判断正确；人工拒绝了“改业务 CSS 迁就截图”的方案。

---

## 案例 3：multipart 文件名中的 `../` 被悄悄归一

**背景**：T27 附件上传要拒绝路径穿越。集成测试直接构造 `filename="../escape.pdf"`，但请求总是以 `escape.pdf` 到达，测试无法证明拒绝逻辑生效。

**AI 建议**：AI 最初怀疑 `safeOriginalName` 的 basename 校验写错，建议增加更多字符串替换。

**人工判断**：真正的问题是 `@fastify/multipart` 在解析阶段已经把路径归一，业务代码看到的是净化后的文件名；继续改业务校验会掩盖解析层行为，也无法证明原始输入被拒绝。

**修改与验证**：在 `app.ts` 的 multipart 注册中加 `preservePath: true`，让路由拿到原始文件名，再由 `safeOriginalName` 明确拒绝 `..`、`/`、`\` 与 basename 不一致；测试用 `rawMultipart` 直接构造 header，避免 `FormData` 再次归一。7 项附件测试通过，路径穿越返回 400 且零元数据。

**证据**：`backend/tests/integration/attachments.test.ts`；`tests/reports/T27-attachments.md`；A24 的伪造文件拒绝与删除下载 404。

**结论**：AI 的第一定位（业务校验）不对，人工通过观察“到达路由的文件名”找到解析层原因。安全测试必须验证原始输入，而不是被框架改写后的值。

---

## 案例 4：干净 clone 上 seed 报 `DepartmentCategory` 缺少导出

**背景**：T34 在 `D:\data\factory-t34-clean` 做干净安装演练。按 README 执行 `pnpm install --frozen-lockfile`、迁移、seed，seed 报 `@prisma/client` 没有 `DepartmentCategory` 导出。

**AI 建议**：AI 先建议检查 `schema.prisma` 是否漏了 enum，或重新执行 `prisma generate`。

**人工判断**：`schema.prisma` 中 enum 存在；当前仓库生成过 Client，所以本地不报错。干净 clone 的 `pnpm install` 只安装依赖，不会自动执行 `prisma generate`，因此 `@prisma/client` 仍是空壳。问题在安装步骤，不在 schema。

**修改与验证**：在干净检出补跑 `pnpm --filter @factory/backend db:generate`，再 `db:deploy` 与受控 seed，成功建立 25 条迁移、5 部门/6 员工/6 用户。随后把 `db:generate`、`db:deploy` 写进 README 与 `docs/operations.md`，并注明跳过 generate 的症状。T34 浏览器闭环 8/8 通过。

**证据**：`tests/reports/T34-clean.md`；`T34-clean-environment.json`；README“首次启动”第 5/6 步。

**结论**：AI 的 schema 方向是误判；人工用“干净环境复现”定位到安装生命周期缺口。该案例直接改进了交付文档。

---

## 案例 5：备份恢复后的金额对不上

**背景**：T33 恢复演练第一次查询 `lineAmountCents` 得到空值/错误值，恢复库明明有订单。

**AI 建议**：AI 建议检查 `pg_restore` 是否漏表，或恢复连接是否指向了错误数据库。

**人工判断**：订单数和附件数都正确，说明 restore 成功；问题更可能是统计 SQL 的列名。检查发现查询用了 `quantity * "unitPrice"`，而实际快照列是 `unitPriceCents`，且金额应按订单明细数量计算。

**修改与验证**：修正查询为 `quantity * "unitPriceCents"`，并在恢复脚本中加入 `ON_ERROR_STOP`，避免 SQL 失败被吞掉。重跑后 `orders=1`、`activeAttachments=1`、`audit=7`、`lineAmountCents=125000`，15 项演练全过。

**证据**：`tests/reports/evidence/A33-A34-drill.json`、`T33-restore-result.json`、`tests/reports/T33-clean-backup-restore.md`。

**结论**：AI 先怀疑恢复流程，人工用“哪些计数正确”缩小到统计 SQL；恢复脚本因此增加了 fail-fast，避免“看似成功、实际查询失败”。

---

## 使用边界

- AI 生成的测试脚本必须实际运行；失败记录保留，修复后追加复测，不覆盖失败历史。
- AI 生成的文档数字以命令输出/证据 JSON 为准，不凭印象填写。
- 涉及安全（上传、会话、审计）与数据一致性（库存、金额、事务）的修改必须由人工审查并有测试。
- 未实现或部分实现的能力（如 R24 的全站弱网草稿）在 PRD、feature-status、追溯表中如实标注，不用“规划中”冒充“已完成”。
