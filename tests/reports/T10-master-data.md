# T10 主数据 API — 完成报告

日期：2026-11-05 ｜ 需求：R02 ｜ 迁移：`20261105152000_t10_master_data`

## 交付内容

- 数据模型：`Customer`、`Supplier`、`Part`；`Department` 增加唯一名称与 `deletedAt`，`Employee` 增加 `deletedAt`。
- API：客户、供应商、配件、部门、员工五类资源的列表、单条、创建、修改、软停用。
- 唯一约束与业务错误码；分页/搜索；审计；管理员专用权限。
- 文档：`docs/api-contract.md` v0.2、`docs/data-dictionary.md` v0.1、`docs/README.md` v1.4。

## 数据模型

| 表 | 唯一约束 | 软停用 | 说明 |
| --- | --- | --- | --- |
| `Department` | `code`、`name` | `active` + `deletedAt` | 有员工/账号时禁止停用 |
| `Employee` | `employeeNo` | 同上 | 部门外键 `Restrict`；员工不是登录账号 |
| `Customer` | `code`、`name` | 同上 | 改名不影响历史订单快照（T12 起） |
| `Supplier` | `code`、`name` | 同上 | M 阶段采购手选，不做默认供应商 |
| `Part` | `code`、`(name, spec)` | 同上 | 同名不同规格是两种配件 |

所有列表按 `createdAt desc, id desc` 排序；默认过滤 `active=true AND deletedAt IS NULL`，`includeInactive=true` 时不过滤。

## API 一览

| 方法 | 路径 | 成功 | 说明 |
| --- | --- | --- | --- |
| GET | `/api/v1/{resource}` | 200 | 分页、搜索、`includeInactive`；员工可按 `departmentId` |
| GET | `/api/v1/{resource}/:id` | 200 | 停用数据仍可读 |
| POST | `/api/v1/{resource}` | 201 | 创建 + 审计 |
| PATCH | `/api/v1/{resource}/:id` | 200 | 已停用返回 409 |
| DELETE | `/api/v1/{resource}/:id` | 200 | 软停用，幂等；无物理删除 |

`{resource}` = `customers` / `suppliers` / `parts` / `departments` / `employees`。全部要求 `ADMIN`。

## 测试与验证

```powershell
pnpm -C backend test
# tests/integration/master-data.test.ts 18 passed
# 全量 10 文件 100 passed

pnpm -r typecheck
# exit 0

.\scripts\verify.cmd
# SUMMARY PASS=9 FAIL=0 SKIP=3（服务未启动时）
```

覆盖场景：

1. 匿名 401、非管理员 403。
2. 客户创建并写审计；重复 code/name 返回 409 业务码。
3. 搜索 + 分页 + 稳定排序；空结果 `data: []`。
4. 客户改名审计记录 before/after。
5. 软停用后默认列表过滤、按 ID 仍可读、重复 DELETE 幂等。
6. 已停用数据 PATCH 返回 409；非法输入 400。
7. 供应商唯一性。
8. 配件 `(name, spec)` 唯一，不同规格可共存。
9. 部门重复、部门有员工/账号时停用 409。
10. 空部门停用后不能再添加员工；员工创建校验部门有效。
11. 员工重复工号、按部门过滤、软停用。

## 遇到的问题

### 迁移 SQL 带 UTF-8 BOM

`prisma migrate dev --create-only` 生成的文件以 BOM 开头，PostgreSQL 报：

```text
syntax error at or near "﻿"
```

处理：`prisma migrate resolve --rolled-back 20261105152000_t10_master_data`，用无 BOM UTF-8 重写 SQL，再 `migrate deploy` 应用 dev/test。

### 全量测试偶发整文件跳过

一次全量运行中 `master-data.test.ts` 因 worker 报 `Can't reach database server` 整体跳过；单跑 18/18 通过，随后全量连续通过。判断为 Vitest worker 瞬时连接问题，与 T06 的 Prisma 引擎启动抖动同类，已记录为环境抖动，不影响结论。

## 已知限制

- 只有 API，没有管理页面；T11 做页面与 A03 端到端。
- 业务表尚未建立，因此“被订单/采购引用不能删除”目前由“所有 DELETE 都是软停用 + 不提供物理删除”保证；T12 起用外键 `Restrict` 加实际约束。
- 部门类别创建后不可改；如确需改类别，应新建部门并迁移人员，避免历史语义漂移。
- 列表搜索为 `contains`，数据量大时需评估索引；当前 M 规模足够。

## 下一步

T11：主数据管理页面（五个 tab/页面）、表单校验、停用确认、分页搜索；A03 先验证重复编码与软停用，订单快照部分待 T12。
