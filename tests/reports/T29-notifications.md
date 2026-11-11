# T29 关键事件通知

日期：2026-11-11 ｜ 需求：R20（M）｜ 验收：A27（M）

## 范围

- 订单的 13 类业务事件生成管理员通知，通知持久化、可区分已读/未读。
- 未读计数与通知列表使用同一接收人口径，标记已读后未读数减一。
- 幂等重放不重复生成通知；通知按接收人隔离，非管理员不可访问。
- 不做 F：通知分类、全部已读、交期/过期提醒。

## 数据模型

`Notification`：`id`、`recipientId`、`eventId`、`orderId`、`type`、`title`、`body`、`readAt?`、`createdAt`。唯一约束 `(recipientId, eventId)`，索引 `(recipientId, readAt, createdAt)`、`(recipientId, createdAt)`、`(orderId)`、`(eventId)`。

迁移：`20261111130209_t29_notifications`，dev/test 均应用（dev 共 23 条迁移）。

## 生成规则

- `recordOrderEvent` 在业务事务内写入 OrderEvent，并返回该事件。
- 同一事务查询所有启用中的 ADMIN，`notification.createMany({ skipDuplicates: true })`，唯一键保证同一接收人同一事件最多一条。
- 13 类事件各一条，标题/正文按事件发生时的中文文案快照；后续修改前端标签不回写。
- 幂等重放命中已有 OrderEvent 时不会再次写事件，因此不会新增通知。
- 通知不是审计日志，不替代 `AuditLog`。

## 接口

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/api/v1/notifications?page&pageSize&unreadOnly` | 当前管理员通知，倒序；`meta` 含 total/unreadCount |
| GET | `/api/v1/notifications/unread-count` | 当前管理员未读数 |
| POST | `/api/v1/notifications/:id/read` | 仅当前接收人；已读重复调用幂等；返回最新未读数 |

- 接收人一律取自会话，不接受请求体/query 的 `recipientId`。
- 跨接收人或不存在返回 404；现场角色 403；匿名 401。
- 列表 `unreadCount` 为全量未读，不受 `unreadOnly` 影响。

## 前端

`frontend/src/pages/admin/NotificationsPage.tsx`：未读 Badge 与未读数、全部/仅未读切换、分页、订单链接、逐条“标为已读”。testid：`notifications-page`、`notification-unread-count`、`notification-row-*`。

## 自动化测试

`backend/tests/integration/notifications.test.ts` 4 项通过：

1. 13 类事件为每个 active ADMIN 各生成一条，标题/正文/订单/类型正确。
2. 同一幂等键重放不新增通知。
3. 标记已读幂等，未读数 3→2；重复标记仍为 2。
4. 跨接收人 404，物流角色 403，匿名 401。

全量回归：27 文件 222 项通过。

## A27 浏览器证据

`tests/reports/evidence/a27-browser.mjs` 使用管理员 Cookie + 无头 Edge：

- 新订单 `ORD-20261111-0002` 走完整流程，生成 13 条通知。
- 到货请求重放后通知数仍为 13。
- 页面未读 13；标记“采购到货已登记”后未读 12，该行变为已读。
- API 列表 `meta.unreadCount` 与未读计数接口均为 12。
- 物流角色访问通知接口 403。

结果：`A27-notifications.json` 13 项 PASS。截图：`T29-notifications-before.png`（13 条未读）、`T29-notifications-after.png`（12 条未读，到货通知已读）。

## 限制

- 仅管理员接收，不按角色/部门路由。
- 不做分类、全部已读、D-7/过期提醒（F）。
- 通知随 OrderEvent 同事务，事件写入失败则通知一并回滚；不提供补发/outbox。
