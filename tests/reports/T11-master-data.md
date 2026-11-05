# T11 主数据页面与 A03（前半段）报告

日期：2026-11-05 ｜ 关联：R02、A03、T10

## 交付物

- `frontend/src/pages/admin/MasterDataPage.tsx`：五个 Tab（客户、供应商、配件、部门、员工），列定义、字段校验、部门类别、员工部门选择。
- `frontend/src/pages/admin/master-data/MasterDataPanel.tsx`：通用列表/新增/编辑/停用面板。
  - TanStack Query 列表，`page`/`pageSize`/`search`/`includeInactive`
  - 搜索 300ms 防抖；分页固定在 `createdAt desc, id desc`
  - 新增/编辑 Modal；API 业务错误就地显示
  - 停用 Popconfirm，成功提示“历史数据仍保留”
  - 已停用行只读；部门/员工下拉只取在职数据
- `frontend/src/main.tsx`：`ConfigProvider` 内增加 antd `<App>`，统一 message 上下文。
- 路由：管理员侧边栏“基础数据”指向 `/admin/master-data`。

## 浏览器验收

环境：生产构建 `pnpm -C frontend build` + `pnpm -C frontend preview`（127.0.0.1:4173，`/api` 代理到 3000），无头 Edge 156 + CDP。

脚本：`.tmp/t11-browser.mjs`（临时验收脚本，不提交）。

结果：**9/9 通过**

```text
PASS admin opens master data page :: /admin/master-data
PASS creates a customer from the form :: C-A03-716222
PASS duplicate customer code shows explicit conflict :: 客户编码已存在
PASS creates a supplier from the form :: S-A03-716222
PASS deactivation hides supplier from the default list :: S-A03-716222
PASS show-inactive reveals the deactivated supplier :: S-A03-716222
PASS department in use cannot be deactivated :: 部门仍有员工或账号，不能停用
PASS creates an employee with a department :: EMP-T11-716222 / 生产一部
PASS no uncaught browser exceptions
```

截图：

- `tests/reports/evidence/T11-master-data.png`
- `tests/reports/evidence/T11-duplicate-code.png`
- `tests/reports/evidence/T11-inactive-supplier.png`
- `tests/reports/evidence/T11-employee.png`

## A03 覆盖情况

已覆盖：

- 重复客户编码由 API 返回 `DUPLICATE_CUSTOMER_CODE`，页面显示“客户编码已存在”，不是通用 500。
- 停用供应商后默认列表立即隐藏；勾选“显示已停用”后可见，状态为“已停用”。
- 有员工/账号的部门停用被 409 拒绝，页面显示“部门仍有员工或账号，不能停用”。
- 员工创建必须选择在职部门，下拉数据来自 `/api/v1/departments?pageSize=100`。

尚未覆盖（依赖后续模块）：

- 修改客户名称后旧订单仍显示下单时快照 —— 订单模型与快照字段在 T12/T14。
- 停用供应商后新建采购单无法选择该供应商，原采购单仍可读 —— 采购在 T15。

因此 A03 在 `tasks/todo.md` 中标记为“前半段完成”。

## 排障记录

1. **AntD 6 文本节点插入空格**：两字按钮渲染成“保 存/取 消/停 用”，自动化匹配统一用 `innerText.replace(/\s+/g, '')`。
2. **隐藏 Popconfirm 残留**：多个 Popconfirm 在 DOM 中保留隐藏节点，选择器必须过滤 `offsetParent !== null`。
3. **AntD 6 Select 结构变化**：`.ant-select-selector` 不存在，改用 `.ant-select` / `.ant-select-content`；用 `mousedown` 打开下拉，单纯 `click()` 不触发。
4. **员工部门下拉为空**：员工 Tab 首次挂载时查询才启用；此前检查发生在 Tab 未真正打开/查询未完成时，接口本身 200 且返回 5 个部门。脚本增加等待下拉选项后再选择。
5. **无头 Edge 间歇性网络失败**：登录/保存偶尔出现“无法连接服务器”，后端日志对应请求可能已成功。将后端与预览改为完整权限运行，并在验收脚本中加入登录与保存的有限重试；产品代码未加入自动重试，避免非幂等创建被重复提交。
6. 调试期间曾在 `main.tsx` 暴露 `window.__queryClient`，交付前已移除并重新构建。
7. `verify.ps1` 在 PowerShell 7 下把 pnpm 写到 stderr 的生命周期行当成错误，测试 100 项全通过却报 exit=1；设置 `PSNativeCommandUseErrorActionPreference = $false` 后恢复正常。

## 验证

- `pnpm -r typecheck` 通过
- `pnpm -C frontend build` 通过（3165 modules，`index-*.js 1,176.04 kB`，gzip 375.58 kB）
- `.\scripts\verify.cmd`：`SUMMARY PASS=11 FAIL=0 SKIP=1`（仅 Vite dev 5173 代理 SKIP，验收使用 4173 生产预览）
- 截图 4 张，浏览器 9 项全通过

## 限制

- 管理页面仅管理员可访问；现场角色无主数据入口。
- 列表搜索使用 `contains`，无全文索引；数据量大时需评估。
- 前端包体较大（AntD Table/Tabs），后续可做路由级拆包。
- A03 的订单快照与采购选择待 T12/T15 补验。
