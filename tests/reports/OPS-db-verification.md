# 记录：核查脚本的“数据库未启动”级联失败与修复

- 记录 ID：OPS-20261104
- 触发：用户运行 `scripts\verify.cmd` 得到 `PASS=5 FAIL=4`，其中 PostgreSQL、两个迁移、后端测试失败
- 时间：2026-11-04 22:40–23:00（Asia/Shanghai）

## 复现

停止数据库后运行核查，得到与截图一致的级联失败：

```text
PostgreSQL ready         FAIL   not accepting connections
Migration (factory_dev)  FAIL   no applied migration; output:
Migration (factory_test) FAIL   no applied migration; output:
backend tests            FAIL   (连接测试库失败)
```

启动数据库后同一命令 `PASS=9 FAIL=0 SKIP=3`。

**结论**：四项 FAIL 是同一个根因——PostgreSQL 未运行；不是代码回归。

## 修复

1. `verify.ps1`：数据库未启动时，迁移检查与后端测试标记 `SKIP` 并给出可操作提示，不再产生 3 条误导性 FAIL；提示改为 `run .\scripts\start-db.cmd`。
2. `backend/tests/integration/helper.ts`：集成测试启动前用 Prisma `SELECT 1` 探测 `DATABASE_URL_TEST`，失败时直接报
   `无法连接测试数据库（…）… 请先运行 scripts\start-db.cmd。`（原 `tests/global-setup.ts` 的 TCP 探测在本机 Vitest 的 globalSetup 环境被系统拒绝 `EACCES`，已删除，改为与测试相同的 Prisma 连接探测。）
3. `docs/operations.md`：记录“数据库不会自动启动”、日志位置、过期 `postmaster.pid` 的处理与常见失败表。

## 未采用

- 曾尝试 `verify.cmd -StartDb` 自动拉起数据库：`pg_ctl` 拉起的 postgres 继承输出管道，导致脚本在管道场景下挂起；且异常终止会留下过期 `postmaster.pid`。该开关已移除，改为明确提示手动启动，避免“自动修复掩盖状态”。

## 证据

- 数据库停止时：`SUMMARY PASS=4 FAIL=3 SKIP=5`（修复前）→ 修复后 `FAIL=1`（仅 PostgreSQL 一项）+ 迁移/测试 SKIP
- 数据库启动后：`SUMMARY PASS=9 FAIL=0 SKIP=3`
- 停止数据库跑测试：输出上述中文提示并以非零退出
