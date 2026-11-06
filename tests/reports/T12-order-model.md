# T12 订单模型、展示号与快照

日期：2026-11-06 ｜ 需求：R03（M）｜ 状态：已完成（模型层；HTTP API 见 T13）

## 交付物

- `backend/prisma/schema.prisma`：`Order`、`OrderItem`、`OrderStatus`、`SequenceCounter`，以及到 `Customer` / `Part` / `AdminUser` 的关系。
- `backend/src/orders/order-number.ts`：`shanghaiDateKey()`、`formatOrderNo()`、`nextOrderNo()`。
- 迁移 `20261106042406_t12_orders`、`20261106042500_t12_order_checks`（dev/test 均已应用）。
- `docs/data-dictionary.md` v0.2 订单章节。

## 设计要点

1. **双身份**：UUID 是内部关联身份，`orderNo` 只是唯一展示号。单号格式 `ORD-YYYYMMDD-0001`，日期按 `Asia/Shanghai` 计算，避免服务器时区影响自然日边界。
2. **并发安全**：单号分配与建单在同一事务中执行，SQL 为
   `INSERT ... ON CONFLICT ("key") DO UPDATE SET "value" = "SequenceCounter"."value" + 1 ... RETURNING "value"`。
   行锁串行化并发调用；回滚会回滚计数，允许空号但不允许重号。
3. **快照**：订单保存客户编码/名称/联系人/电话，明细保存产品编码/名称/规格/单价。主数据后续改名不改历史单据，满足 A03 的“历史可追溯”。
4. **金额与数量**：数量为正整数，单价为整数分；除应用层校验外，数据库 CHECK 作为最后防线。行金额由 `quantity * unitPriceCents` 计算，不冗余存储。
5. **引用保护**：客户、配件、创建人被订单引用时 `onDelete: Restrict`；订单删除才级联删除明细。

## 验证

命令（backend 目录，数据库需已启动）：

```
$env:DATABASE_URL='postgresql://postgres@127.0.0.1:55432/factory_test?schema=public'
node --env-file=../.env ./node_modules/prisma/build/index.js migrate deploy
pnpm typecheck
pnpm test
```

结果：

- `tests/integration/order-model.test.ts`：5 项通过。
  - 12 个并发事务分配 `ORD-20261106-0001`–`0012`，全部落库且无重复。
  - 客户/配件改名后，订单仍返回建单快照。
  - 被引用的客户/配件物理删除失败。
  - 数量 0、-1、单价 -1 被 CHECK 拒绝；合法明细可写入。
  - 重复 `orderNo` 被唯一约束拒绝。
- `tests/unit/order-number.test.ts`：3 项通过（UTC 16:00 北京跨日、四位补零、非法输入）。
- 全量：**12 个文件、108 项测试通过**；`pnpm typecheck` 通过。

## 问题与处理

- `prisma migrate dev` 报告 T10 迁移在应用后被修改（此前为修复 UTF-8 BOM 改过文件），校验和不一致。处理：确认 dev 库只有演示数据后执行 `migrate reset --force --skip-seed`，再生成 T12 迁移。**没有对生产库执行 reset**；后续若遇到同类问题应通过新迁移而不是改历史文件。
- Prisma 不支持 CHECK 约束：单独创建 `20261106042500_t12_order_checks` 迁移，用 `ALTER TABLE ... ADD CONSTRAINT` 补充。

## 已知限制 / 下一步

- 尚无 HTTP 建单、列表、详情接口；错误码、分页与 `operation-summary` 在 T13 完成。
- 交期目前是 timestamp，接口层将按北京时间自然日校验并统一输出；不做跨时区工厂配置。
- M 只支持单明细规则由 API 层限制，模型保留多明细能力（A05 为 F）。
