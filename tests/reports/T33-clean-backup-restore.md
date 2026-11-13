# T33 干净库、受控 seed 与备份恢复

日期：2026-11-14 ｜ 需求：R26 ｜ 验收：A33、A34（数据库/API 部分）

## 1. 目标与边界

T33 解决“换一台机器/换一个库还能不能把系统装起来、把数据带走”：

- 新建隔离库，执行全部迁移，只通过受控 seed 建立身份与主数据；
- 通过真实 API 建订单、上传附件，停止/重启后仍可读；
- 备份数据库与附件到同一目录，写可校验的 manifest；
- 恢复到另一个隔离库，核对订单、金额、附件与源库不变。

T33 不覆盖：浏览器端关闭后端后的错误态、跨浏览器闭环、整机 clone 安装，这些放在 T34。

## 2. 脚本与安全约束

### 备份 `scripts/backup.ps1` / `backup.cmd`

```powershell
.\scripts\backup.cmd -Database factory_clean_t33
```

- 只接受安全的库名（小写字母/数字/下划线），拒绝 `postgres`/`template0`/`template1`；
- `pg_dump -Fc` 生成 `database.dump`，同时复制 `backend/uploads`（或 `-UploadDir`）为 `uploads/`；
- 生成 `manifest.json`：`databaseDump.sha256`/字节数、每个附件的相对路径/SHA-256/字节数、`fileCount`、`totalBytes`、`appGitCommit`/`appGitDirty`、`pgDumpVersion`、创建时间；
- 默认输出 `D:\data\factory-backups\<db>-<yyyyMMdd-HHmmss>`，已存在则拒绝覆盖；
- 备份前应停止后端写入，manifest 中的 note 也明确这一点。

### 恢复 `scripts/restore.ps1` / `restore.cmd`

```powershell
.\scripts\restore.cmd `
  -BackupDir 'D:\data\factory-backups\factory_clean_t33-20261114-001226' `
  -TargetDatabase factory_restore_t33
```

- 目标库必须不同于 manifest 中的源库，且拒绝 `factory_dev`/`factory_test`/系统库；
- 目标库或目标上传目录已存在时，必须显式 `-Force`；
- 新建空库后 `pg_restore --no-owner --no-privileges`，附件复制到独立上传目录；
- 输出并写入 `tests/reports/evidence/T33-restore-result.json`：订单数、活跃附件数、审计数、订单行金额、上传文件数/字节；
- 恢复过程不写源库；演练最后再次查询源库确认不变。

### 受控 seed `backend/prisma/seed.ts`

- 生产（`NODE_ENV=production`）必须 `SEED_ALLOW_PRODUCTION=1`；
- 非 `_dev` 结尾的库必须 `SEED_CONFIRM_DATABASE=<库名>`；
- 测试库仍要求 `SEED_ALLOW_TEST=1`；
- 这样即使 `DATABASE_URL` 指错，也不会静默给干净库/恢复库灌种子。

## 3. A33/A34 演练

脚本：`tests/reports/evidence/a33-a34-drill.mjs`
结果：`A33-A34-drill.json`，15/15 通过。

演练步骤：

1. 创建 `factory_clean_t33`，执行 25 条迁移；
2. 受控 seed：5 个部门、6 名员工、6 个账号；
3. 启动 API（3101），管理员登录，建客户/供应商/配件，建 100 件 × ¥12.50 订单；
4. 上传 142B PDF 附件；
5. 停止 API 再启动，同一 API 端口读回订单和附件；
6. 停止 API，执行备份；
7. 恢复 `factory_clean_t33` → `factory_restore_t33`；
8. 启动恢复库 API（3102），读回订单，带会话下载附件并逐字节比对；
9. 查询源库订单/附件数，确认未变。

关键结果：

| 项目 | 值 |
| --- | --- |
| 迁移数 | 25 |
| 订单 | `ORD-20261114-0001`，100 × ¥12.50 = ¥1,250.00 |
| 附件 | `T33-备份附件.pdf`，142B，SHA-256 `554f5147…` |
| 备份目录 | `D:\data\factory-backups\factory_clean_t33-20261114-001226` |
| 恢复库 | `factory_restore_t33` |
| 恢复计数 | orders=1，activeAttachments=1，auditLogs=7，lineAmountCents=125000 |
| 恢复附件 | 1 个文件，142B，下载字节一致 |
| 源库 | orders=1，attachments=1，未变 |

`A33-A34-drill.json` 的 15 项检查：

- 干净库迁移、订单、附件、计数；
- 重启后订单/附件仍可读；
- manifest 存在且附件进入备份；
- 恢复订单、附件、金额、上传文件；
- 恢复后可读、附件可下载；
- 源库未变。

## 4. 运行记录（可复现）

```powershell
# 1) 干净库
& 'D:\tools\pgsql\bin\createdb.exe' -h 127.0.0.1 -p 55432 -U postgres factory_clean_t33

# 2) 迁移 + 受控 seed
$env:DATABASE_URL='postgresql://postgres@127.0.0.1:55432/factory_clean_t33?schema=public'
pnpm --filter @factory/backend db:deploy
$env:SEED_CONFIRM_DATABASE='factory_clean_t33'
pnpm --filter @factory/backend db:seed

# 3) 演练（内部启动/停止 API、备份、恢复、逐字节下载）
node tests\reports\evidence\a33-a34-drill.mjs

# 4) 手工备份/恢复
.\scripts\backup.cmd -Database factory_clean_t33
.\scripts\restore.cmd -BackupDir 'D:\data\factory-backups\factory_clean_t33-20261114-001226' -TargetDatabase factory_restore_t33
```

## 5. 已知限制

- 备份与附件复制是“停写后的一致性快照”，不是在线热备，也不支持 PITR；
- 恢复只做数据库 + 上传目录，不备份 Node/PostgreSQL 安装包本身；
- 脚本假定本机 `D:\tools\pgsql\bin` 与 trust 认证，局域网/生产环境需另配认证与网络策略；
- T33 只验证数据库/API 层；浏览器关闭后端错误态、换浏览器可见性、整机 clone 安装由 T34 收口；
- `factory_clean_t33` / `factory_restore_t33` 保留用于复核；`factory_restore_smoke` 为临时冒烟库，可手动删除。

## 6. 证据索引

- `tests/reports/evidence/A33-A34-drill.json`
- `tests/reports/evidence/T33-restore-result.json`
- `D:\data\factory-backups\factory_clean_t33-20261114-001226\manifest.json`
- `scripts/backup.ps1`、`scripts/restore.ps1`
- `docs/operations.md` 第 5–6 节
