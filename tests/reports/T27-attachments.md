# T27 订单附件存档与 A24 验收

日期：2026-11-11 ｜ 需求：R17 ｜ 验收：A24

## 范围

订单级文件存档：管理员上传、查看、下载和软删除。M 版只保证“原样保存、受控访问、可追溯”，不解析内容，不做在线预览、版本管理、病毒扫描或自动清理。

允许 PDF、PNG、JPG/JPEG、XLSX，单文件默认不超过 5 MiB（`MAX_UPLOAD_BYTES`）。上传必须同时通过扩展名、声明 MIME 和文件头 Magic bytes 三层校验；XLSX 还要求 ZIP 头包含 `[Content_Types].xml` 与 `xl/workbook.xml|.bin`。

## 数据与存储

`OrderAttachment` 保存订单、原始文件名、UUID 存储键、MIME、扩展名、字节数、上传人和软删除字段。索引：

- `storageKey` 唯一；
- `(orderId, deletedAt)`，支撑订单有效附件列表；
- `(createdAt)`。

物理文件写入 `UPLOAD_DIR/orders/<orderId>/<uuid><ext>`。原始文件名只作为元数据，下载时通过 `Content-Disposition` 的 ASCII 回退与 `filename*=UTF-8''` 还原，不参与磁盘路径。服务端拒绝 `/`、`\`、`..`、控制字符、空名和超过 200 字符的名称，并校验最终路径位于上传根目录内。

上传顺序为“写文件 → 事务写元数据/审计”。事务失败会删除刚写入的文件，避免出现有元数据无文件的幽灵记录；写盘失败不会创建元数据。

删除为软删除：写 `deletedAt/deletedById` 并追加 `ATTACHMENT_DELETE` 审计，物理文件保留。重复删除、已删除附件的元数据/下载均返回 404。

## 接口

| 方法与路径 | 权限 | 说明 |
| --- | --- | --- |
| `POST /api/v1/orders/:orderId/attachments` | ADMIN | multipart 字段 `file`，单请求一个文件，成功 201 |
| `GET /api/v1/orders/:orderId/attachments` | ADMIN | 未删除附件，倒序 |
| `GET /api/v1/orders/:orderId/attachments/:attachmentId` | ADMIN | 单条元数据，跨订单 404 |
| `GET /api/v1/orders/:orderId/attachments/:attachmentId/download` | ADMIN | 流式原始字节，中文名 RFC 5987 |
| `DELETE /api/v1/orders/:orderId/attachments/:attachmentId` | ADMIN | 软删除 + 审计 |

错误码：`FILE_REQUIRED`、`FILE_FIELD_INVALID`、`FILE_EMPTY`、`INVALID_FILE_NAME`、`FILE_TOO_LARGE`、`UNSUPPORTED_FILE_TYPE`、`MIME_MISMATCH`、`FILE_CONTENT_MISMATCH`、`UNSUPPORTED_MEDIA_TYPE`、`ATTACHMENT_WRITE_FAILED`；资源不存在统一 404，越权 403，未登录 401。

## 集成测试（7 项）

`backend/tests/integration/attachments.test.ts`：

1. PDF 上传、列表、元数据、下载字节一致、审计存在；
2. PNG、JPEG、XLSX 合法文件均通过 Magic bytes；
3. 伪造扩展名/MIME/内容被 415 拒绝，且数据库无元数据；
4. raw multipart 路径穿越返回 400，超限返回 413；
5. 现场角色 403，跨订单引用 404；
6. 软删除后列表/下载 404、审计追加、物理文件仍存在、重复删除 404；
7. 未知订单 404、匿名 401。

测试上传目录为 `backend/.tmp/uploads-test`，每个用例前后整目录清理，不污染 `backend/uploads`。`@fastify/multipart` 默认会归一化 `../escape.pdf`，因此关闭 `preservePath` 会导致穿越拒绝测试失去意义；应用显式设置 `preservePath: true`。

## A24 浏览器证据（11 项 PASS）

脚本：`tests/reports/evidence/a24-browser.mjs`；结果：`tests/reports/evidence/A24-browser.json`。

1. 管理员在订单详情看到附件卡片并上传 142B PDF；
2. 刷新后附件行仍在；
3. 下载链接指向当前订单/当前附件；
4. 伪造 `.pdf`（内容为文本）上传被拒绝；
5. 拒绝后列表无幽灵行；
6. 带会话下载返回 200；
7. 下载字节与上传完全一致；
8. 下载保留中文原始文件名；
9. UI 软删除后行消失；
10. 删除后下载 404；
11. 切换物流身份后附件列表 403。

截图：

- `tests/reports/evidence/T27-order-attachments.png`：附件卡片、文件行、下载/删除操作；
- `tests/reports/evidence/T27-attachment-rejected.png`：伪造 PDF 被拒提示，列表仍只有合法文件。

## 验收口径

- 合法文件可上传、刷新可见、下载字节一致、中文名可还原；
- 伪造类型、超限、路径穿越、跨订单、现场角色越权均被拒绝；
- 失败上传不留下元数据或孤儿文件；
- 删除只软删除并留审计，物理文件按保留策略存在；
- 附件内容不被解析，不进入订单状态机、库存、利润或审计载荷正文。

## 已知限制

- 单请求只处理一个文件；页面一次选择一个文件，可连续上传多个附件。
- 上限固定为配置值，未做按订单/角色配额。
- 仅做文件类型与结构头校验，不做病毒扫描、宏检测、内容脱敏或在线预览。
- 软删除不物理清理；生产环境需另配备份保留与清理作业。
- 不提供版本历史、替换、批量打包下载或外部分享链接。
