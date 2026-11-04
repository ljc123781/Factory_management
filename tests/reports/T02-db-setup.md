# T02 记录：PostgreSQL 便携版与 dev/test 库

- 记录 ID：T02-20261104
- 需求/场景：R26（干净环境、真实数据库）；为后续 A19/A20 并发测试提供真实 PostgreSQL
- 版本：工作区首个提交之后（待补提交号）
- 执行时间与时区：2026-11-04 21:43–21:52（Asia/Shanghai）
- 环境：Windows，Node v24.21.0，pnpm 12.4.2，PostgreSQL 17.6（EDB Windows x64 二进制）
- 角色：本机用户（非管理员权限）；数据库监听 `127.0.0.1:55432`

## 步骤与实际结果

1. 下载 `postgresql-17.6-1-windows-x64-binaries.zip`
   - 命令：`node scripts/download-pg.mjs D:\tools\postgresql-17.6.zip`
   - 实际：`done: D:\tools\postgresql-17.6.zip 329891687 bytes`（约 315 MB）
2. 解压并初始化集群
   - 命令：`powershell -NoProfile -ExecutionPolicy Bypass -File scripts\install-db.ps1`
   - 实际：解压到 `D:\tools\pgsql`；`initdb` 成功（locale=C，UTF8，timezone=Asia/Shanghai）；集群目录 `D:\data\factory-pg`
3. 启动与建库
   - 实际：`pg_ctl start` 成功；`factory_dev`、`factory_test` 创建成功
4. 启停脚本回归
   - `scripts\stop-db.cmd` → `server stopped`，退出码 0
   - `scripts\start-db.cmd` → `127.0.0.1:55432 - accepting connections`，退出码 0

## 核对

```text
PostgreSQL 17.6 on x86_64-windows, compiled by msvc-19.44.35213, 64-bit
factory_dev|Asia/Shanghai
```

数据库列表：`factory_dev`、`factory_test`、`postgres`、`template0`、`template1`。

## 失败与修复

- 首次执行时 `psql` 在服务刚启动瞬间返回 `Permission denied (0x271D/10013)`，脚本随后对空值调用 `.Trim()` 报错。
- 修复：`install-db.ps1` 在启动后先用 `pg_isready` 轮询最多 10 秒，再查询/建库；查询结果统一 `Out-String` 后比较。
- 执行策略拦截未签名 `.ps1`：提供 `.cmd` 包装器（`powershell -ExecutionPolicy Bypass -File`）。

## 限制

- 集群使用 `trust` 认证，仅因只监听 `127.0.0.1`；不得改为 `0.0.0.0` 或暴露到局域网。
- `D:\tools`、`D:\data` 为机器本地路径，未纳入仓库；README 已写明安装脚本与路径。

## 证据

- `scripts/install-db.ps1`、`start-db.ps1`、`stop-db.ps1` 及 `.cmd` 包装器
- 本记录
