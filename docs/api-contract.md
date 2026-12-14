# 接口合同

版本：v1.6（2026-12-14，T32 + 安全复核）
适用范围：当前已实现的 `/api/v1` 接口。后续任务按同一格式追加，未实现的接口不会提前写入。

## 通用约定

- Base URL：`/api/v1`；请求与响应均为 UTF-8 JSON。
- 每个响应带 `x-request-id`；错误体固定为：

```json
{
  "error": { "code": "ERROR_CODE", "message": "面向用户的中文说明", "details": null },
  "requestId": "uuid"
}
```

- `details` 仅在参数校验等场景出现；服务端错误不返回堆栈、SQL、文件路径。
- 认证：`factory_session` Cookie（HttpOnly、SameSite=Lax、Path=/）。浏览器同源请求自动携带；跨域必须 `credentials: 'include'` 且 Origin 在白名单内。
- 未登录：`401 UNAUTHENTICATED`；已登录但无权限：`403 FORBIDDEN`。
- 时间：ISO 8601 UTC 字符串；业务日期按 `Asia/Shanghai` 解释（金额与日期规则见后续文档）。

## 认证

### POST /api/v1/auth/login

请求：

```json
{ "email": "admin@factory.local", "password": "Factory123!" }
```

- `email`：trim、转小写，最长 254。
- `password`：1–1024 字符。

成功 `200`：

```json
{
  "user": {
    "id": "uuid",
    "email": "admin@factory.local",
    "name": "系统管理员",
    "role": "ADMIN",
    "department": null
  },
  "expiresAt": "2026-11-05T17:03:43.626Z"
}
```

同时下发 `Set-Cookie: factory_session=...; Max-Age=43200; Path=/; HttpOnly; SameSite=Lax`（生产环境加 `Secure`）。

失败：

| 状态 | code | 场景 |
| --- | --- | --- |
| 400 | `VALIDATION_ERROR` | 缺字段、邮箱格式错误 |
| 401 | `INVALID_CREDENTIALS` | 未知邮箱、密码错误、账号停用（统一文案，防枚举） |
| 403 | `ACCOUNT_MISCONFIGURED` | 密码正确，但角色与部门类别不匹配或部门停用 |
| 429 | `LOGIN_RATE_LIMITED` | 同一 IP+邮箱 15 分钟内失败 5 次后的临时封禁；响应带 `Retry-After`（秒） |

### POST /api/v1/auth/logout

无请求体。成功 `204`，撤销当前会话并清 Cookie；无会话或重复退出同样 `204`。

### GET /api/v1/auth/me

成功 `200`，结构与登录成功一致。每次请求实时读取账号状态、角色与部门，不使用 JWT 缓存。

失败 `401 UNAUTHENTICATED`（无 Cookie、过期、已撤销、账号停用、部门失配）；响应会清掉无效 Cookie。

### 通用安全响应与脚本调用约束

- 全局响应头：`x-content-type-options: nosniff`、`x-frame-options: DENY`、`referrer-policy: no-referrer`、`permissions-policy: camera=(), microphone=(), geolocation=()`、`content-security-policy: default-src 'none'; frame-ancestors 'none'; base-uri 'none'`；生产环境追加 `strict-transport-security: max-age=31536000; includeSubDomains`。
- CORS 由 `CORS_ORIGINS` 精确配置，只允许白名单 Origin，并启用 credentials；不使用通配符。
- 写接口金额以整数分计算，金额工具会在累加或转换时拒绝超出 PostgreSQL `INT4` 范围的值；不会回绕或截断。调用方应把 `AMOUNT_OVERFLOW` 作为输入错误处理。
- 登录限流按 `IP + email` 计数，失败 5 次/15 分钟触发 429；客户端应遵守 `Retry-After`，不要自动无限重试。

## 授权约定

- 角色与部门检查全部在后端：`requireRole`、`requireDepartmentScope`、行级 `assertDepartmentAccess`，见 [permissions.md](permissions.md)。
- 已登录但角色/部门不符：`403 FORBIDDEN`；跨部门资源默认 403（不泄露是否存在）。
- 请求体或请求头里的 `actorId`、`role`、`x-role` 不参与鉴权；身份只来自 `factory_session`。
- 响应字段按显式 allowlist 投影，现场角色不会收到采购价、销售价、利润；生产任务的工艺价仅在任务开关开启时返回。
- 每个响应仍带 `x-request-id`，403/401 也使用统一错误体。

## 主数据（R02）

管理员专用：所有主数据接口要求有效会话且角色为 `ADMIN`；未登录 `401`，其他角色 `403`。
客户、供应商、配件、部门、员工共用同一套列表/分页/停用语义。

### 通用列表参数

| 参数 | 类型 | 默认 | 说明 |
| --- | --- | --- | --- |
| `page` | 整数 ≥1 | 1 | 页码 |
| `pageSize` | 整数 1–100 | 20 | 每页条数；超过 100 返回 400 |
| `search` | string ≤100 | — | 编码/名称/联系人/电话/规格的大小写不敏感包含搜索 |
| `includeInactive` | `true`/`false` | `false` | 为 `false` 时只返回 `active=true` 且未软删除的数据 |
| `departmentId` | UUID | — | 仅员工列表，按部门过滤 |

列表成功 `200`：

```json
{
  "data": [{ "id": "uuid", "code": "C-001", "name": "华东机械", "active": true, "deletedAt": null }],
  "pagination": { "page": 1, "pageSize": 20, "total": 1, "totalPages": 1 }
}
```

排序固定为 `createdAt desc, id desc`，保证同一页内顺序稳定。空结果返回 `"data": []`，不返回样例数据。

### 资源与字段

| 资源 | 路径 | 可写字段 | 唯一规则 |
| --- | --- | --- | --- |
| 客户 | `/customers` | `code`、`name`、`contactName`、`phone` | `code`、`name` |
| 供应商 | `/suppliers` | 同上 | `code`、`name` |
| 配件 | `/parts` | `code`、`name`、`spec`、`unit` | `code`；`name + spec` |
| 部门 | `/departments` | `code`、`name`、`category` | `code`、`name`；`category` 创建后不可改 |
| 员工 | `/employees` | `employeeNo`、`name`、`phone`、`departmentId` | `employeeNo` |

- `code` / `employeeNo`：1–40 字符，字母或数字开头，可含 `.` `_` `-`；创建后不可修改。
- `name`：trim 后 1–100 字符；`spec`：1–100；`phone`：≤40；`contactName`：≤60。
- 员工必须属于存在且有效的部门；部门停用后不能再新增或调入该部门员工。
- 部门 `category` 只能是 `PRODUCTION`、`LOGISTICS`、`QC`、`PACKAGING`。

### 单条读取 / 新增 / 修改 / 停用

| 方法 | 路径 | 成功 | 说明 |
| --- | --- | --- | --- |
| `GET` | `/{resource}/:id` | 200 `{ "data": ... }` | 停用数据仍可按 ID 读取，用于历史展示 |
| `POST` | `/{resource}` | 201 `{ "data": ... }` | 创建并写审计 |
| `PATCH` | `/{resource}/:id` | 200 `{ "data": ... }` | 只改允许字段；空 body 400；已停用 409 |
| `DELETE` | `/{resource}/:id` | 200 `{ "data": ... }` | **软停用**：`active=false`、`deletedAt=now`，不物理删除；重复调用幂等 |

- 客户改名不会改写历史订单：订单保存客户名称快照（T12 起）。
- 部门仍有员工或账号时，`DELETE` 返回 `409 DEPARTMENT_IN_USE`，`details` 给出 `employees`/`users` 数量。
- 被采购、订单、生产等业务引用的主数据不允许物理删除；业务表一律通过外键 `Restrict` 与快照保留历史。

### 主数据错误码

| 状态 | code | 场景 |
| --- | --- | --- |
| 400 | `VALIDATION_ERROR` | 字段为空/超长/编码格式错误、分页越界、员工部门不存在 |
| 400 | `INVALID_DEPARTMENT` | 指定部门不存在或已停用 |
| 403 | `FORBIDDEN` | 非管理员 |
| 404 | `NOT_FOUND` | ID 不存在 |
| 409 | `DUPLICATE_CUSTOMER_CODE` / `DUPLICATE_CUSTOMER_NAME` | 客户编码/名称冲突 |
| 409 | `DUPLICATE_SUPPLIER_CODE` / `DUPLICATE_SUPPLIER_NAME` | 供应商冲突 |
| 409 | `DUPLICATE_PART_CODE` / `DUPLICATE_PART_NAME_SPEC` | 配件编码/名称+规格冲突 |
| 409 | `DUPLICATE_DEPARTMENT_CODE` / `DUPLICATE_DEPARTMENT_NAME` | 部门冲突 |
| 409 | `DUPLICATE_EMPLOYEE_NO` | 工号冲突 |
| 409 | `MASTER_DATA_INACTIVE` | 对已停用数据执行修改 |
| 409 | `DEPARTMENT_IN_USE` | 部门仍有员工或账号 |

## 订单（R03，M 版单产品）

所有接口仅管理员可访问；匿名 401，其他角色 403。

### POST /api/v1/orders

```json
{
  "customerId": "uuid",
  "dueDate": "2026-12-01",
  "remark": "可选，最多 500 字",
  "items": [
    { "partId": "uuid", "quantity": 100, "unitPriceCents": 1250 }
  ]
}
```

- `items` 当前必须且只能有 1 条（M 版单产品）；数量为正整数，单价为非负整数分。
- `dueDate` 为北京时间的自然日 `YYYY-MM-DD`，服务端按 Asia/Shanghai 校验真实日期。
- 客户或产品不存在/已停用时返回 `400 INVALID_CUSTOMER` / `INVALID_PART`。
- 成功 201，`data` 含 `orderNo`（`ORD-YYYYMMDD-0001`）、客户快照、产品快照、`totalAmountCents` 与明细 `lineAmountCents`；事务内写 `order.create` 审计。

### GET /api/v1/orders

查询参数：`page`（默认 1）、`pageSize`（1–100，默认 20）、`search`（单号/客户编码/客户名称，忽略大小写）、`status`。

响应：

```json
{
  "data": [
    {
      "id": "uuid",
      "orderNo": "ORD-20261106-0001",
      "customerName": "订单客户",
      "dueDate": "2026-12-01T00:00:00.000Z",
      "status": "PENDING_PURCHASE",
      "itemCount": 1,
      "totalAmountCents": 125000,
      "createdAt": "2026-11-06T04:30:00.000Z"
    }
  ],
  "pagination": { "page": 1, "pageSize": 20, "total": 1, "totalPages": 1 }
}
```

固定按 `createdAt desc, id desc` 排序；空结果 `data: []`。

### GET /api/v1/orders/:id

返回完整订单、明细与 `createdBy`（姓名/邮箱）；不存在 404 `NOT_FOUND`。

### GET /api/v1/orders/:id/operation-summary

返回订单状态、逐明细 `{ itemId, ordered, purchased, arrived, produced, passed, packed, shipped }` 与 `allowedActions`。累计值全部取自业务记录：采购按采购单、到货按到货记录、生产按有效反馈、质检按已放行量、包装按包装记录、发货按发货记录。`allowedActions` 由 `backend/src/orders/state.ts` 的后端策略统一计算，前端不得自行推断。

动作与状态对应：

| 动作 | 前置状态与条件 |
| --- | --- |
| `CREATE_PURCHASE` | `PENDING_PURCHASE` |
| `RECEIVE_PURCHASE` | `PURCHASING` 且尚未全部到货 |
| `DISPATCH_PRODUCTION` | 已全部到货、尚未下发生产 |
| `DISPATCH_QC` | `IN_PRODUCTION` 且生产任务已完工 |
| `DECIDE_QC` | `PENDING_QC` 且品控已录入结果 |
| `DISPATCH_PACKING` | `QC_DONE` 且已放行量大于 0 |
| `TRIGGER_SHIPMENT` | `PACKING` 且已包装量大于 0 |

### GET /api/v1/orders/:id/timeline

仅管理员；返回订单摘要、按时间升序的事件流与九阶段投影。事件来自业务事务内写入的 `OrderEvent`，不是按当前状态伪造。

```json
{
  "data": {
    "order": {
      "id": "uuid",
      "orderNo": "ORD-20261108-0011",
      "status": "COMPLETED",
      "customerName": "A15客户683605",
      "dueDate": "2026-12-28T00:00:00.000Z",
      "createdAt": "2026-11-08T07:03:23.454Z"
    },
    "events": [
      {
        "id": "uuid",
        "type": "ORDER_CREATED",
        "actor": {
          "id": "uuid",
          "name": "系统管理员",
          "email": "admin@factory.local",
          "role": "ADMIN"
        },
        "resourceType": "Order",
        "resourceId": "uuid",
        "quantity": 100,
        "fromStatus": null,
        "toStatus": "PENDING_PURCHASE",
        "metadata": { "orderNo": "ORD-20261108-0011" },
        "createdAt": "2026-11-08T07:03:23.454Z"
      }
    ],
    "stages": [
      {
        "key": "ORDER",
        "label": "订单创建",
        "state": "DONE",
        "completedAt": "2026-11-08T07:03:23.454Z",
        "note": null
      },
      {
        "key": "ELECTROPLATING",
        "label": "电镀",
        "state": "NOT_APPLICABLE",
        "completedAt": null,
        "note": "M 版本不启用电镀工序"
      }
    ]
  }
}
```

- 阶段固定九项，顺序为 `ORDER`、`PURCHASE`、`ARRIVAL`、`PRODUCTION`、`QC`、`PACKING`、`SHIPPING`、`COMPLETED`、`ELECTROPLATING`；状态为 `PENDING` / `ACTIVE` / `DONE` / `NOT_APPLICABLE`。
- `ELECTROPLATING` 在 M 版恒为 `NOT_APPLICABLE`，且事件流中不会出现任何电镀类型事件。
- 事件类型：`ORDER_CREATED`、`PURCHASE_CREATED`、`ARRIVAL_RECORDED`、`PRODUCTION_DISPATCHED`、`PRODUCTION_REPORTED`、`QC_DISPATCHED`、`QC_RECORDED`、`QC_PASSED`、`PACKING_DISPATCHED`、`PACKING_RECORDED`、`SHIPMENT_TRIGGERED`、`SHIPMENT_RECORDED`、`ORDER_COMPLETED`。
- 非管理员 403；订单不存在 404。

### GET /api/v1/orders/:id/profit

仅管理员；按订单、采购、生产快照计算订单毛利。金额全部为整数分，聚合过程不经过浮点。

```json
{
  "data": {
    "orderId": "uuid",
    "orderNo": "ORD-20261111-0001",
    "status": "COMPLETED",
    "salesCents": 125000,
    "purchaseCents": 25200,
    "productionCents": 12000,
    "grossProfitCents": 87800,
    "grossMarginBasisPoints": 7024,
    "grossMarginPercent": 70.24,
    "calculatedAt": "2026-11-11T11:55:00.000Z",
    "disclaimer": "按订单、采购与生产反馈快照计算的订单毛利，不等同于最终财务利润。",
    "basis": {
      "orderItems": [{ "id": "uuid", "quantity": 100, "unitPriceCents": 1250, "amountCents": 125000 }],
      "purchaseItems": [{ "id": "uuid", "quantity": 120, "unitPriceCents": 210, "amountCents": 25200 }],
      "productionFeedbacks": [{ "id": "uuid", "quantity": 100, "processUnitPriceCents": 120, "amountCents": 12000 }]
    }
  }
}
```

计算口径：

- 销售额 = Σ 订单明细 `quantity × unitPriceCents`（建单快照）。
- 采购成本 = Σ 采购明细 `quantity × unitPriceCents`；采购 120 件、报工 100 件时按实际采购量计入，不做分摊。
- 生产成本 = Σ 有效报工 `quantity × 生产任务 processUnitPriceCents`。
- 毛利 = 销售额 − 采购成本 − 生产成本；负毛利原样返回，不归零。
- 毛利率基点 = `Math.round(毛利 × 10000 ÷ 销售额)`；销售额为 0 时毛利率返回 0，避免除零和 `NaN`。
- `disclaimer` 固定说明这是订单口径毛利，不等同于最终财务利润；接口不写库存、不生成会计凭证。
- 权限：非管理员 403；订单不存在 404。

### PATCH /api/v1/orders/:id

M 版不提供通用状态修改，也不支持撤销/删除。管理员调用同样返回 `409 STATUS_CHANGE_NOT_ALLOWED`，状态只能由采购、到货、生产、质检、包装、发货等业务动作推进。

### 订单错误码

| 状态 | code | 场景 |
| --- | --- | --- |
| 400 | `VALIDATION_ERROR` | 数量/单价/日期/备注/明细数不合法 |
| 400 | `INVALID_CUSTOMER` | 客户不存在或已停用 |
| 400 | `INVALID_PART` | 产品不存在或已停用 |
| 403 | `FORBIDDEN` | 非管理员 |
| 404 | `NOT_FOUND` | 订单不存在 |
| 409 | `STATUS_CHANGE_NOT_ALLOWED` | 尝试用 PATCH 直接改状态或撤销 |

## 采购单（R04，M 版一单一采购）

所有接口仅管理员可访问；匿名 401，其他角色 403。下单成功后订单从 `PENDING_PURCHASE` 进入 `PURCHASING`。

### POST /api/v1/orders/:orderId/purchase-orders

```json
{
  "supplierId": "uuid",
  "remark": "可选，最多 500 字",
  "items": [
    { "orderItemId": "uuid", "partId": "uuid", "quantity": 100, "unitPriceCents": 252 }
  ]
}
```

- `items` 当前必须且只能有 1 条；采购数量与单价均为正整数/非负整数分。
- `orderItemId` 必须属于路径中的订单，否则 `400 ORDER_ITEM_NOT_IN_ORDER`，事务回滚且不留下采购子项。
- 订单已有采购单时 `409 PURCHASE_ALREADY_EXISTS`；每张订单最多一张采购单（数据库 `orderId` 唯一）。
- 供应商或采购配件不存在/已停用时 `400 INVALID_SUPPLIER` / `INVALID_PART`。
- 成功 201，返回采购单号（`PO-YYYYMMDD-0001`）、供应商快照、配件快照、明细与 `totalAmountCents`；同一事务写 `purchase.create` 审计。

### GET /api/v1/orders/:orderId/purchase-orders

返回该订单的采购单数组 `{ data: [...] }`；无采购时 `{ "data": [] }`。订单不存在 404。

### GET /api/v1/purchase-orders/:id

返回采购单、关联订单摘要、供应商快照、明细快照与 `totalAmountCents`；不存在 404。

### 采购错误码

| 状态 | code | 场景 |
| --- | --- | --- |
| 400 | `VALIDATION_ERROR` | 明细数量/金额/备注等不合法 |
| 400 | `INVALID_SUPPLIER` | 供应商不存在或已停用 |
| 400 | `INVALID_PART` | 采购配件不存在或已停用 |
| 400 | `ORDER_ITEM_NOT_IN_ORDER` | 明细不属于该订单 |
| 403 | `FORBIDDEN` | 非管理员 |
| 404 | `NOT_FOUND` | 订单或采购单不存在 |
| 409 | `PURCHASE_ALREADY_EXISTS` | 订单已有采购单 |
| 409 | `ORDER_NOT_PURCHASABLE` | 订单当前状态不允许采购 |

## 到货（R05，M 版一次有效到货）

仅物流角色可登记；管理员与物流可查询历史。每次写请求必须携带 `Idempotency-Key` 请求头。

### POST /api/v1/purchase-items/:purchaseItemId/arrivals

```json
{ "quantity": 100, "arrivedAt": "2026-11-06T14:32:40+08:00", "remark": "可选" }
```

- `quantity` 正整数；`arrivedAt` 可省略（默认服务端当前时间），带时区 ISO 8601。
- 在事务内对采购明细行 `SELECT ... FOR UPDATE`，再累计 `SUM(arrivals.quantity)`；超过采购量返回 `409 ARRIVAL_EXCEEDS_PURCHASE`，details 含 `purchaseQuantity`、`alreadyArrived`、`requested`、`remaining`。
- 同键同体重放返回首次响应（201）与相同记录 ID，响应头 `Idempotency-Replayed: true`；同键异体 `409 IDEMPOTENCY_KEY_REUSED`。
- 缺 `Idempotency-Key` 返回 `400 IDEMPOTENCY_KEY_REQUIRED`。
- 到齐后采购单转 `ARRIVED`，部分到货为 `PARTIALLY_ARRIVED`；订单仍保持 `PURCHASING`。
- 成功 201，返回到货行、采购单/订单摘要、`cumulativeArrived`、`remainingQuantity`、`purchaseStatus`；写 `arrival.create` 审计。

### GET /api/v1/purchase-items/:purchaseItemId/arrivals

返回 `{ data: { purchaseItemId, purchaseOrderId, purchaseNo, purchaseQuantity, arrivedQuantity, remainingQuantity, arrivals: [...] } }`；管理员与物流可读，其他角色 403。

### GET /api/v1/arrivals/pending

返回尚未到齐的采购明细，供物流现场页展示。仅管理员/物流可读。

```json
{
  "data": [
    {
      "purchaseItemId": "uuid",
      "purchaseOrderId": "uuid",
      "purchaseNo": "PO-20261106-0003",
      "purchaseStatus": "ORDERED",
      "orderId": "uuid",
      "orderNo": "ORD-20261106-0006",
      "customerName": "A07客户",
      "dueDate": "2026-12-01",
      "supplierName": "A07供应商",
      "partCode": "PRT-A07-RM",
      "partName": "A07原料",
      "partSpec": "原料规格",
      "partUnit": "件",
      "purchaseQuantity": 100,
      "arrivedQuantity": 0,
      "remainingQuantity": 100
    }
  ]
}
```

过滤剩余为 0 的明细；按采购明细创建时间、ID 升序。

### GET /api/v1/arrivals/by-key/:key

按幂等键查询一笔到货请求的结果，用于超时后的“查询结果”。仅管理员/物流可读；普通用户只能查询自己创建的键。

| 状态 | 含义 |
| --- | --- |
| 200 | `COMPLETED`，`data` 含 `status`、`responseStatus`、`resourceId`、`arrival` |
| 202 | `IN_PROGRESS`，服务端仍在处理，可稍后重试查询 |
| 404 | 键不存在、已过期或不属于当前用户，`IDEMPOTENCY_NOT_FOUND` |

`arrival` 取自首次成功响应的 `data`，字段与 POST 返回到货行一致。

### 到货错误码

| 状态 | code | 场景 |
| --- | --- | --- |
| 400 | `VALIDATION_ERROR` | 数量非正整数、时间格式错误 |
| 400 | `IDEMPOTENCY_KEY_REQUIRED` | 缺少幂等键 |
| 403 | `FORBIDDEN` | 非物流角色（查询允许管理员/物流） |
| 404 | `NOT_FOUND` | 采购明细不存在 |
| 409 | `ARRIVAL_EXCEEDS_PURCHASE` | 累计到货超过采购量 |
| 409 | `IDEMPOTENCY_KEY_REUSED` | 同键不同请求体 |
| 409 | `IDEMPOTENCY_IN_PROGRESS` | 同键请求仍在处理中 |
| 404 | `IDEMPOTENCY_NOT_FOUND` | 查询的幂等键不存在、过期或不属于当前用户 |

## 生产任务（R07，M 版一单一任务）

管理员在采购全部到货后下发；生产角色只能读取、反馈本部门任务。单价仅在管理员或任务 `unitPriceVisible=true` 时返回。

### POST /api/v1/orders/:orderId/production-orders

```json
{
  "orderItemId": "uuid",
  "departmentId": "uuid",
  "processName": "车削",
  "quantity": 100,
  "processUnitPriceCents": 120,
  "unitPriceVisible": true,
  "sourcePartId": "uuid"
}
```

- 仅管理员；订单必须 `PURCHASING` 且该明细的采购单已全部到货，否则 `409 PRODUCTION_NOT_READY`，details 含 `pendingPurchaseItemIds`。
- `quantity` 必须等于订单明细数量，否则 `400 PRODUCTION_QUANTITY_MISMATCH`；每张订单明细只能下发一次，重复 `409 PRODUCTION_ALREADY_EXISTS`。
- 部门必须是启用的生产部门，否则 `400 INVALID_DEPARTMENT`；来源配件必须属于本订单的采购明细，否则 `400 INVALID_SOURCE_PART`。
- 成功 201，写入产品/来源配件/部门快照，订单转 `IN_PRODUCTION`，写 `production.dispatch` 审计。

### GET /api/v1/orders/:orderId/production-orders

仅管理员；返回该订单的生产任务数组 `{ data: [...] }`。

### GET /api/v1/production-orders/:id

管理员或本部门生产角色；跨部门 `403 FORBIDDEN`。返回任务、完成量/剩余量、状态与（按开关裁剪后的）工艺单价。

### GET /api/v1/tablet/production/my-tasks

生产角色；返回本部门 `PENDING`/`IN_PROGRESS` 任务，按创建时间升序，字段含 `orderNo`、产品/来源配件快照、`processName`、`quantity`、`completedQuantity`、`remainingQuantity`、`status`、`unitPriceVisible`、`processUnitPriceCents?`、`dueDate`。

### GET /api/v1/tablet/production/order-history

生产角色；返回本部门最近 50 条 `COMPLETED` 任务。

### POST /api/v1/production-orders/:id/feedbacks

```json
{ "quantity": 40, "note": "可选，最多 500 字" }
```

- 仅本部门生产角色；必须携带 `Idempotency-Key`，缺失 `400 IDEMPOTENCY_KEY_REQUIRED`。
- 事务内锁定任务行并累计反馈；累计超过任务量返回 `409 PRODUCTION_FEEDBACK_EXCEEDS_TASK`，details 含 `taskQuantity`、`alreadyCompleted`、`requested`、`remaining`。
- 任务已完成再反馈返回 `409 PRODUCTION_ALREADY_COMPLETED`。
- 部分反馈转 `IN_PROGRESS`，累计达到任务量转 `COMPLETED`；写 `production.feedback` 审计。
- 同键同体重放返回首次 201 与相同记录，响应头 `Idempotency-Replayed: true`；同键异体 `409 IDEMPOTENCY_KEY_REUSED`。

### GET /api/v1/production-orders/:id/feedbacks

管理员或本部门生产角色；返回反馈明细、`completedQuantity` 与 `remainingQuantity`。

### 生产错误码

| 状态 | code | 场景 |
| --- | --- | --- |
| 400 | `VALIDATION_ERROR` | 数量/工艺名/金额不合法 |
| 400 | `INVALID_DEPARTMENT` | 非生产部门或部门已停用 |
| 400 | `INVALID_SOURCE_PART` | 来源配件不属于本订单采购明细 |
| 400 | `PRODUCTION_QUANTITY_MISMATCH` | 下发数量不等于订单明细数量 |
| 403 | `FORBIDDEN` | 非管理员下发，或跨部门读取/报工 |
| 404 | `NOT_FOUND` | 订单/任务不存在 |
| 409 | `PRODUCTION_NOT_READY` | 采购未全部到货 |
| 409 | `PRODUCTION_ALREADY_EXISTS` | 该订单明细已下发 |
| 409 | `PRODUCTION_ALREADY_COMPLETED` | 任务已完成仍继续报工 |
| 409 | `PRODUCTION_FEEDBACK_EXCEEDS_TASK` | 累计反馈超过任务量 |

## 质检（R09，M 版全合格 + 管理员 PASS）

管理员在生产任务完成后下发质检；品控录入检验结果；只有管理员 PASS 的合格量才进入可包装供给。M 版拒绝不合格、返工与报废。

### POST /api/v1/orders/:orderId/inspections

```json
{ "productionOrderId": "uuid", "quantity": 100 }
```

- 仅管理员；订单必须 `IN_PRODUCTION`，生产任务必须 `COMPLETED` 且累计反馈等于任务量。
- `quantity` 必须等于任务量，否则 `400 INSPECTION_QUANTITY_MISMATCH`；一个任务只能下发一次，重复 `409 INSPECTION_ALREADY_EXISTS`。
- 成功 201，订单转 `PENDING_QC`，写 `inspection.dispatch` 审计。

### GET /api/v1/orders/:orderId/inspections

仅管理员；返回该订单的质检记录数组 `{ data: [...] }`。

### GET /api/v1/inspections/pending

仅品控；返回 `PENDING` 质检，按创建时间升序，字段含订单号、客户、产品、部门、工艺、待检数量、下发时间。

### GET /api/v1/inspections/:id

管理员或品控；返回质检、`InspectionResult`、订单状态与操作者。

### POST /api/v1/inspections/:id/results

```json
{ "inspectedQuantity": 100, "qualifiedQuantity": 100, "unqualifiedQuantity": 0, "note": "可选" }
```

- 仅品控；必须 `PENDING`，且 `qualified + unqualified = inspected`、`inspected <= quantity`，否则 `400 VALIDATION_ERROR`。
- M 版 `unqualifiedQuantity > 0` 返回 `400 UNQUALIFIED_NOT_SUPPORTED`。
- 成功 201，写入唯一结果，状态转 `RECORDED`，订单仍 `PENDING_QC`；`passedQuantity` 保持 0。重复录入 `409 INSPECTION_ALREADY_RECORDED`。

### POST /api/v1/inspections/:id/decision

```json
{ "decision": "PASS", "note": "可选" }
```

- 仅管理员；必须 `RECORDED`，否则 `409 INSPECTION_NOT_RECORDED`。
- `REWORK` / `SCRAP` 返回 `400 DECISION_NOT_SUPPORTED`；存在不合格返回 `409 PARTIAL_QUALITY_NOT_SUPPORTED`。
- `PASS` 写入 `passedQuantity=qualifiedQuantity`、状态 `PASSED`，订单转 `QC_DONE`，写 `inspection.pass` 审计。
- 重复 PASS 返回 200 同一记录，`passedQuantity` 不再累加。

### 质检错误码

| 状态 | code | 场景 |
| --- | --- | --- |
| 400 | `INSPECTION_QUANTITY_MISMATCH` | 下发数量与生产任务量不一致 |
| 400 | `UNQUALIFIED_NOT_SUPPORTED` | M 版提交不合格数量 |
| 400 | `DECISION_NOT_SUPPORTED` | M 版选择 REWORK/SCRAP |
| 403 | `FORBIDDEN` | 非管理员下发/决策，或跨角色录入 |
| 404 | `NOT_FOUND` | 订单/生产任务/质检不存在 |
| 409 | `PRODUCTION_NOT_COMPLETED` | 生产任务未完工即下发质检 |
| 409 | `INSPECTION_ALREADY_EXISTS` | 该生产任务已下发质检 |
| 409 | `INSPECTION_ALREADY_RECORDED` | 重复录入检验结果 |
| 409 | `INSPECTION_NOT_RECORDED` | 未录入结果即决策 |
| 409 | `PARTIAL_QUALITY_NOT_SUPPORTED` | 存在不合格仍尝试 PASS |

## 包装（R10，M 版单次可分包）

管理员在质检放行后下发包装；包装现场按“已放行 − 已包装”登记，后台与现场使用同一累计值。M 版一单只支持一个产品明细。

### POST /api/v1/orders/:orderId/dispatch-packing

- 仅管理员；订单必须 `QC_DONE`，否则 `409 ORDER_NOT_PACKABLE`。
- 已放行数量必须大于 0，否则 `409 NOTHING_TO_PACK`；已处于 `PACKING` 或已有包装记录返回 `409 PACKING_ALREADY_DISPATCHED`。
- 成功 200：`{ data: { orderId, orderNo, status: "PACKING" } }`，写 `packing.dispatch` 审计。

### POST /api/v1/orders/:orderId/packing-records

请求头必须带 `Idempotency-Key`，否则 `400 IDEMPOTENCY_KEY_REQUIRED`。

```json
{ "quantity": 100, "remark": "可选" }
```

- 仅包装角色；订单必须已下发包装（`PACKING`），否则 `409 PACKING_NOT_DISPATCHED`。
- `quantity` 为正整数且不得超过 `passedQuantity - packedQuantity`，否则 `409 PACKING_EXCEEDS_PASSED`。
- 成功 201，返回记录、操作者、累计放行/已包装/剩余与订单状态；同键同体重放返回首次结果并带 `idempotency-replayed: true`。
- 写 `packing.create` 审计，审计资源为该包装记录。

### GET /api/v1/orders/:orderId/packing-summary

管理员或包装角色；返回订单状态、客户/交期、每个明细的 `orderedQuantity/passedQuantity/packedQuantity/remainingQuantity`、汇总累计和包装记录。

### GET /api/v1/orders/:orderId/packing-records

管理员或包装角色；返回该订单包装记录数组。

### GET /api/v1/tablet/packing/queue

仅包装角色；返回 `PACKING` 且剩余大于 0 的订单，按交期、创建时间升序，字段含客户、产品、交期、已放行/已包装/剩余。

### 包装错误码

| 状态 | code | 场景 |
| --- | --- | --- |
| 400 | `IDEMPOTENCY_KEY_REQUIRED` | 包装登记缺少幂等键 |
| 400 | `MULTI_ITEM_NOT_SUPPORTED` | 订单存在多个明细 |
| 403 | `FORBIDDEN` | 非包装角色登记，或非管理员下发 |
| 404 | `NOT_FOUND` | 订单不存在 |
| 409 | `ORDER_NOT_PACKABLE` | 质检未放行或状态不允许下发 |
| 409 | `NOTHING_TO_PACK` | 放行数量为 0 |
| 409 | `PACKING_ALREADY_DISPATCHED` | 重复下发或已有包装记录 |
| 409 | `PACKING_NOT_DISPATCHED` | 未下发包装即登记 |
| 409 | `PACKING_EXCEEDS_PASSED` | 本次数量超过已放行未包装数量 |

## 发货（R11，M 版单次足量发货）

管理员在包装完成后触发发货；物流只能发“已包装未发货”且“应交未发货”的较小值。足量后订单自动完成。M 版一单只支持一个产品明细。

### POST /api/v1/orders/:orderId/trigger-shipment

- 仅管理员。
- 订单必须为 `PACKING`，否则 `409 ORDER_NOT_SHIPPABLE`；已处于 `SHIPPING` 返回 `409 SHIPMENT_ALREADY_TRIGGERED`；已完成返回 `409 ORDER_ALREADY_COMPLETED`。
- 已包装数量必须大于 0，否则 `409 NOTHING_TO_SHIP`。
- 成功 200：`{ data: { orderId, orderNo, status: "SHIPPING" } }`，写 `shipment.trigger` 审计。

### POST /api/v1/orders/:orderId/shipments

- 仅物流角色；必须携带 `Idempotency-Key`，否则 `400 IDEMPOTENCY_KEY_REQUIRED`。
- 请求体：`{ quantity: number（正整数）, remark?: string（≤500） }`。
- 订单必须已触发（`SHIPPING`），否则 `409 SHIPMENT_NOT_TRIGGERED`；已完成返回 `409 ORDER_ALREADY_COMPLETED`。
- 可发量 `available = min(已包装 − 已发货, 应交 − 已发货)`；`quantity > available` 返回 `409 SHIPMENT_EXCEEDS_REMAINING`，details 含订单量、包装量、已发量、两个剩余量、可发量与本次请求量。
- 成功 201，返回发货记录、操作者、订单量/包装量/发货量/剩余与订单状态；同键同体重放返回首次结果并带 `idempotency-replayed: true`。
- 累计发货达到订单量时订单转 `COMPLETED`，写 `shipment.create` 与 `order.complete` 审计。

### GET /api/v1/orders/:orderId/shipment-summary

管理员或物流角色；返回订单状态、客户/交期、每个明细的 `orderedQuantity/packedQuantity/shippedQuantity/remainingToShip`、订单级累计（含 `remainingPacked`、`remainingOrdered`、`remainingQuantity`）和发货记录。

### GET /api/v1/orders/:orderId/shipments

管理员或物流角色；返回该订单发货记录数组。

### GET /api/v1/tablet/logistics/queue

仅物流角色；返回 `SHIPPING` 且可发量大于 0 的订单，按交期、创建时间升序，字段含客户、产品、交期、应交/已包装/已发货/可发。

### 发货错误码

| 状态 | code | 场景 |
| --- | --- | --- |
| 400 | `IDEMPOTENCY_KEY_REQUIRED` | 发货登记缺少幂等键 |
| 400 | `MULTI_ITEM_NOT_SUPPORTED` | 订单存在多个明细 |
| 403 | `FORBIDDEN` | 非物流角色登记，或非管理员触发 |
| 404 | `NOT_FOUND` | 订单不存在 |
| 409 | `ORDER_NOT_SHIPPABLE` | 包装未完成或状态不允许触发 |
| 409 | `SHIPMENT_ALREADY_TRIGGERED` | 重复触发发货 |
| 409 | `NOTHING_TO_SHIP` | 已包装数量为 0 |
| 409 | `SHIPMENT_NOT_TRIGGERED` | 未触发就登记发货 |
| 409 | `ORDER_ALREADY_COMPLETED` | 订单完成后继续发货 |
| 409 | `SHIPMENT_EXCEEDS_REMAINING` | 本次数量超过可发货量 |

## 库存（R13/R14，M 版手工维护）

库存只由管理员手工增减；到货、生产、包装、发货不自动改库存，也不做预占或预警。数量始终为非负整数，全部接口仅 ADMIN 可访问。

### GET /api/v1/inventory/parts

- 查询参数：`page`、`pageSize`（1–100，默认 20）、`search`（名称/规格/编码，忽略大小写）。
- 返回所有启用且未删除的配件，左连接库存；无库存行时 `inventoryId=null`、`quantity=0`、`version=0`、`updatedAt=null`。
- 排序：名称、编码升序。响应 `{ data: [...], pagination }`。

### GET /api/v1/inventory/products

- 查询参数同上；搜索名称/规格/`productKey`。
- 返回已有成品库存，含 `sourceOrder: { id, orderNo } | null`；按更新时间倒序、productKey 升序。

### POST /api/v1/inventory/parts/adjust

- 必须携带 `Idempotency-Key`，否则 `400 IDEMPOTENCY_KEY_REQUIRED`。
- 请求体：`{ partId: uuid, delta: 非零整数, reason: string（1–200） }`。
- 首次建账只允许 `delta > 0`；无库存时负向调整返回 `409 STOCK_NOT_FOUND`。
- 调整后为负返回 `409 STOCK_INSUFFICIENT`，库存与流水均不变。
- 成功 200：`{ data: { inventoryId, partId, before, delta, after, logId }, requestId }`。
- 同键同体重放首次结果；同键异体 `409 IDEMPOTENCY_KEY_REUSED`。

### POST /api/v1/inventory/products/adjust

- 必须携带 `Idempotency-Key`。
- 请求体：`{ productKey?: string, productName?: string, productSpec?: string, sourceOrderId?: uuid|null, delta: 非零整数, reason: string（1–200） }`。
- `productKey` 可省略，但此时必须提供 `productName`；系统用规范化名称+规格派生 `AUTO-<sha256 前 24 位>`，并发首建收敛到同一身份。
- 首次负向 `409 STOCK_NOT_FOUND`；不足 `409 STOCK_INSUFFICIENT`。
- `sourceOrderId` 不存在时 `400 SOURCE_ORDER_NOT_FOUND`。
- 成功 200：`{ data: { inventoryId, productKey, before, delta, after, logId }, requestId }`。

### GET /api/v1/inventory/parts/:id/logs

### GET /api/v1/inventory/products/:id/logs

- 按盘点 ID 查流水，倒序分页，默认 20 条；不存在返回 404。
- 每条含 `before/delta/after/reason/sourceOrderId/idempotencyKey/createdAt/actor{id,name,email}`。

### 库存错误码

| 状态 | code | 场景 |
| --- | --- | --- |
| 400 | `IDEMPOTENCY_KEY_REQUIRED` | 调整缺少幂等键 |
| 400 | `SOURCE_ORDER_NOT_FOUND` | 成品来源订单不存在 |
| 403 | `FORBIDDEN` | 非管理员访问 |
| 404 | `NOT_FOUND` | 库存或流水不存在 |
| 409 | `STOCK_NOT_FOUND` | 首次负向调整，尚无库存身份 |
| 409 | `STOCK_INSUFFICIENT` | 调整后数量为负 |
| 409 | `IDEMPOTENCY_KEY_REUSED` | 同键不同请求体 |

## 订单附件（R17，M：一类文件安全存档）

附件只存档、不解析。全部接口仅 ADMIN 可访问；附件必须属于 URL 中的订单，跨订单引用返回 404。物理文件由服务端 UUID 存储键命名，原始文件名只作为元数据，下载不暴露本地路径。

### POST /api/v1/orders/:orderId/attachments

- `Content-Type: multipart/form-data`，字段名固定为 `file`，单请求一个文件。
- 允许扩展名与 MIME：`.pdf`=`application/pdf`、`.png`=`image/png`、`.jpg/.jpeg`=`image/jpeg`、`.xlsx`=`application/vnd.openxmlformats-officedocument.spreadsheetml.sheet`。
- 上限：`MAX_UPLOAD_BYTES`，默认 5 MiB；超限 413。
- 服务端同时校验扩展名、声明 MIME 与文件头 Magic bytes；XLSX 还要求 ZIP 头及 `[Content_Types].xml`、`xl/workbook.xml|.bin` 条目名。
- 原始文件名会执行 NFC 规范化；拒绝 `/`、`\`、`..`、控制字符、空名和超过 200 字符的名称。
- 成功 `201`：

```json
{
  "data": {
    "id": "uuid",
    "orderId": "uuid",
    "originalName": "验收单.pdf",
    "mimeType": "application/pdf",
    "extension": ".pdf",
    "sizeBytes": 142,
    "createdAt": "2026-11-11T12:18:00.000Z",
    "uploadedBy": { "id": "uuid", "name": "系统管理员", "email": "admin@factory.local" },
    "downloadUrl": "/api/v1/orders/uuid/attachments/uuid/download"
  },
  "requestId": "uuid"
}
```

- 文件先写入临时最终键，数据库事务失败会删除已写文件；不会出现“有元数据无文件”的幽灵记录。

### GET /api/v1/orders/:orderId/attachments

- 返回未删除附件，按上传时间倒序：`{ data: [Attachment], requestId }`。

### GET /api/v1/orders/:orderId/attachments/:attachmentId

- 返回单个未删除附件元数据；附件不属于该订单或已删除时 404。

### GET /api/v1/orders/:orderId/attachments/:attachmentId/download

- 流式返回原始字节；`Content-Type` 为存档 MIME，`Content-Disposition: attachment` 同时带 ASCII 与 `filename*=UTF-8''`，并设置 `X-Content-Type-Options: nosniff`、`Cache-Control: private, no-store`。
- 元数据存在但磁盘文件缺失时 404 `NOT_FOUND`，不暴露绝对路径。

### DELETE /api/v1/orders/:orderId/attachments/:attachmentId

- 软删除：写 `deletedAt/deletedById` 并追加 `ATTACHMENT_DELETE` 审计；物理文件保留以支持恢复/清理策略。
- 删除后列表、元数据与下载均 404；重复删除 404。
- 成功 200：`{ data: { id, deletedAt }, requestId }`。

### 附件错误码

| 状态 | code | 场景 |
| --- | --- | --- |
| 400 | `FILE_REQUIRED` | 没有 multipart 文件 |
| 400 | `FILE_FIELD_INVALID` | 字段名不是 `file` |
| 400 | `FILE_EMPTY` | 0 字节文件 |
| 400 | `INVALID_FILE_NAME` | 路径穿越、分隔符、控制字符或超长名称 |
| 403 | `FORBIDDEN` | 非管理员访问 |
| 404 | `NOT_FOUND` | 订单/附件不存在、跨订单或已删除 |
| 413 | `FILE_TOO_LARGE` | 超过 5 MiB |
| 415 | `UNSUPPORTED_FILE_TYPE` | 扩展名不在白名单 |
| 415 | `MIME_MISMATCH` | 声明 MIME 与扩展名不一致 |
| 415 | `FILE_CONTENT_MISMATCH` | Magic bytes 与声明类型不一致 |
| 415 | `UNSUPPORTED_MEDIA_TYPE` | 请求不是 multipart |
| 500 | `ATTACHMENT_WRITE_FAILED` | 磁盘写入失败，可重试 |

## 导出（R19，M 版订单列表）

### GET /api/v1/exports/:type

- 当前仅 `type=orders`；其他类型 404 `NOT_FOUND`。
- 仅管理员可访问；未登录 401，现场角色 403。
- query：
  - `search`（可选，≤100 字符）：匹配订单号、客户编码或客户名称，与订单列表一致。
  - `status`（可选）：八种订单状态之一。
- 不分页：一次读取所有匹配订单并生成文件；文件内容对应该次读取快照。
- 成功 200，`Content-Type: application/vnd.openxmlformats-officedocument.spreadsheetml.sheet`；`Content-Disposition: attachment; filename="orders-YYYYMMDD-HHmmss.xlsx"`；`Cache-Control: private, no-store`；`X-Content-Type-Options: nosniff`。
- 工作表名“订单列表”，首行冻结；列固定为：订单号、客户编码、客户名称、交期、状态、产品编码、产品名称、规格、数量、单价（元）、订单金额（元）、创建时间。
- 金额为数值单元格（元），单价/金额格式 `#,##0.00`；状态为中文标签；日期时间按 Asia/Shanghai。
- 空结果仍返回合法 xlsx，仅保留表头，不写入样例或占位业务数据。
- 多明细订单在 M 版不会出现；若数据异常为多明细，产品编码写“N 项”、名称/规格用“；”合并，数量与金额按合计导出。

## 通知（R20，M 版关键事件通知）

订单事件与通知在同一事务写入；13 类订单事件各生成一条通知，接收人为所有启用中的管理员。通知按接收人隔离，非管理员一律 403。通知标题/正文是事件发生时的快照，后续修改中文标签不会回写。

### GET /api/v1/notifications

- 仅管理员；接收人取自会话，不接受 `recipientId` 参数。
- query：`page`（默认 1）、`pageSize`（默认 20，上限 100）、`unreadOnly`（可选，`true` 时只返回未读）。
- 按 `createdAt` 倒序；`meta` 返回 `page/pageSize/total/unreadCount`，`unreadCount` 是当前接收人的全量未读数，不受 `unreadOnly` 影响。
- 成功 200：`{ data: [Notification], meta, requestId }`。

### GET /api/v1/notifications/unread-count

- 仅管理员；返回 `{ data: { unreadCount }, requestId }`，与列表 `meta.unreadCount` 同一口径。

### POST /api/v1/notifications/:id/read

- 仅管理员；只能操作当前接收人的通知，跨接收人或不存在返回 404。
- 已读通知再次调用幂等，不改 `readAt`，仍返回该通知与最新未读数。
- 成功 200：`{ data: Notification, meta: { unreadCount }, requestId }`。

### 通知字段

`id`、`recipientId`、`eventId`、`orderId`、`type`（OrderEvent 类型）、`title`、`body`、`readAt`（未读为 null）、`createdAt`。

## 看板（R21，M 版只读统计）

三个端点均为只读、仅管理员（未登录 401，现场角色 403），并从当前持久化业务数据实时聚合；不新增统计表。M 版不提供负责人、日期筛选，固定覆盖全部订单；响应中的 `scope: "ALL_ORDERS"` 明确这一口径。

### GET /api/v1/dashboard/order-stats

- 返回八种订单状态，含数量为 0 的状态；`totalOrders` 恒等于 `byStatus` 各项 `count` 之和。
- 成功 200：

```json
{
  "data": {
    "scope": "ALL_ORDERS",
    "totalOrders": 34,
    "byStatus": [
      { "status": "PENDING_PURCHASE", "label": "待采购", "count": 3 },
      { "status": "PURCHASING", "label": "采购中", "count": 10 }
    ],
    "calculatedAt": "2026-11-12T11:45:12.832Z"
  },
  "requestId": "…"
}
```

### GET /api/v1/dashboard/production-progress

- 任务总数与 PENDING/IN_PROGRESS/COMPLETED 状态计数来自 `ProductionOrder`；下发数量为任务数量之和，已报工数量为 `ProductionFeedback.quantity` 之和。
- `progressBasisPoints = round(reportedQuantity * 10000 / dispatchedQuantity)`，下发数量为 0 时为 0；`progressPercent = basisPoints / 100`，上限 100。
- 不计算每小时产能，不返回工时/效率字段；`note` 明确说明“无工时数据，不计算每小时产能”。
- 成功 200：

```json
{
  "data": {
    "totalTasks": 21,
    "statusCounts": { "PENDING": 3, "IN_PROGRESS": 0, "COMPLETED": 18 },
    "dispatchedQuantity": 2100,
    "reportedQuantity": 1900,
    "progressBasisPoints": 9048,
    "progressPercent": 90.48,
    "calculatedAt": "2026-11-12T11:45:12.832Z",
    "note": "按生产任务下发数量与实际报工数量汇总；无工时数据，不计算每小时产能。"
  },
  "requestId": "…"
}
```

### GET /api/v1/dashboard/profit-stats

- 逐订单复用订单利润口径：销售额为订单行 `quantity × unitPriceCents`，采购成本为采购行 `quantity × unitPriceCents`，生产成本为有效报工 `quantity × processUnitPriceCents`；再对全部订单求和重算毛利与毛利率。
- `byOrder` 返回每张订单的 `orderId/orderNo/status/createdAt` 与三项成本、毛利、毛利率，供页面下钻核对；订单为空时返回 0 与 `byOrder: []`，不写入样例数据。
- 成功 200：

```json
{
  "data": {
    "orderCount": 34,
    "salesCents": 4137500,
    "purchaseCents": 781200,
    "productionCents": 228000,
    "grossProfitCents": 3128300,
    "grossMarginBasisPoints": 7561,
    "grossMarginPercent": 75.61,
    "byOrder": [
      {
        "orderId": "…",
        "orderNo": "ORD-20261111-0002",
        "status": "COMPLETED",
        "createdAt": "2026-11-11T13:05:00.000Z",
        "salesCents": 125000,
        "purchaseCents": 25200,
        "productionCents": 12000,
        "grossProfitCents": 87800,
        "grossMarginBasisPoints": 7024,
        "grossMarginPercent": 70.24
      }
    ],
    "calculatedAt": "2026-11-12T11:45:12.832Z",
    "disclaimer": "按订单、采购与生产反馈快照计算的订单毛利，不等同于最终财务利润。"
  },
  "requestId": "…"
}
```

## 异常上报（R22）

只记录现场问题，不改变订单数量、任务完成量或订单状态；本版本没有处理状态、处理人、预计时间与处理反馈。现场四类角色可上报并只读自己的记录，管理员可读全部。

### POST /api/v1/tablet/exceptions

请求体：

```json
{
  "orderId": "订单 UUID",
  "productionOrderId": "可选，生产任务 UUID",
  "description": "5–1000 字的问题描述"
}
```

- `orderId` 必填且订单存在；`productionOrderId` 可选，必须属于该订单，否则 400 `EXCEPTION_TASK_ORDER_MISMATCH`。
- 只有 `PRODUCTION` 可关联任务，且任务部门必须等于账号部门，否则 403 `EXCEPTION_TASK_FORBIDDEN`；其他现场角色只能报订单级。
- 生产账号未分配部门时，`GET /options` 返回 403 `EXCEPTION_DEPARTMENT_REQUIRED`。
- 成功 201：

```json
{
  "data": {
    "id": "…",
    "orderId": "…",
    "orderNo": "ORD-20261112-0016",
    "customerName": "A15客户683605",
    "productionOrderId": "…",
    "productionTask": { "productName": "A15成品683605", "processName": "A29 车削", "departmentName": "生产一部" },
    "description": "A29 现场异常：夹具磨损导致尺寸偏差，已停机并隔离本批物料。",
    "reporter": { "id": "…", "name": "生产一部员工", "email": "pro-a@factory.local", "role": "PRODUCTION", "departmentName": "生产一部" },
    "createdAt": "2026-11-12T12:39:00.000Z"
  }
}
```

- 同一事务写 `AuditLog`（`exception.report` / `ExceptionReport`）；不写订单、任务、库存或通知。

### GET /api/v1/tablet/exceptions/options

- 现场角色可用；返回未完成订单（最多 100 条）与订单级产品/数量。
- `PRODUCTION` 只返回含本部门生产任务的订单，并附该部门最近一条 `productionTask`（含 `completedQuantity`）；其他角色 `productionTask: null`。

### GET /api/v1/tablet/exceptions

- Query：`page/pageSize/search`；`search` 匹配订单号、客户名、上报人姓名、描述。
- ADMIN 返回全部；现场角色只返回 `reporterId` 为当前账号的记录。
- 200：`{data:[…],meta:{page,pageSize,total}}`。

### GET /api/v1/tablet/exceptions/:id

- ADMIN 可读任意记录；现场角色仅可读自己的记录，其余 404。
- 无 PATCH/DELETE 接口，上报后不可修改。

## 审计（R23）

写操作统一追加 `AuditLog`，不新增审计查询、修改或删除接口；`GET/PATCH/PUT/DELETE /api/v1/audit-logs*` 均返回 404 `ROUTE_NOT_FOUND`。

- 成功：与业务写入同一事务写 `result=SUCCESS`，`action` 如 `customer.create`、`arrival.create`、`notification.read`，带 `actorId`、`resourceType/resourceId`、`requestId`、脱敏 `before/after`。
- 失败：事务回滚后由全局 `onError` 在事务外追加 `result=FAILURE`，`action=<method>.failed`、`resourceType=HttpRequest`、`resourceId` 为请求路径，`metadata` 仅含 `method/path/statusCode/errorCode`；不保存请求体，避免密码、令牌或业务内容落库。
- `x-request-id` 请求头（≤128 字符）会原样作为 `requestId` 并回写响应头，可与审计行关联；缺省生成 UUID。
- 脱敏在写入前递归执行，密码、secret、token、authorization、cookie、session、salt、credential、api key 等键替换为 `[REDACTED]`。

## 错误码索引（当前）

| code | 含义 |
| --- | --- |
| `VALIDATION_ERROR` | 请求参数不合法 |
| `AMOUNT_OVERFLOW` | 金额或金额累加超出可存储范围 |
| `LOGIN_RATE_LIMITED` | 登录尝试过于频繁，需按 `Retry-After` 等待 |
| `INVALID_CREDENTIALS` | 登录凭据错误 |
| `ACCOUNT_MISCONFIGURED` | 账号角色/部门配置冲突 |
| `UNAUTHENTICATED` | 未登录或会话失效 |
| `FORBIDDEN` | 已登录但无权限（T08 起使用） |
| `NOT_FOUND` / `ROUTE_NOT_FOUND` | 资源或接口不存在 |
| `CONFLICT` 类 | 业务状态冲突（主数据冲突见上表；后续接口定义具体 code） |
| `DUPLICATE_*` | 主数据唯一约束冲突 |
| `MASTER_DATA_INACTIVE` | 对已停用主数据执行修改 |
| `INVALID_DEPARTMENT` / `DEPARTMENT_IN_USE` | 员工部门无效 / 部门仍被引用 |
| `INVALID_CUSTOMER` / `INVALID_PART` / `INVALID_SUPPLIER` | 订单或采购引用的主数据不存在或已停用 |
| `PURCHASE_ALREADY_EXISTS` / `ORDER_NOT_PURCHASABLE` / `ORDER_ITEM_NOT_IN_ORDER` | 采购单重复、订单状态不允许采购、明细跨订单 |
| `IDEMPOTENCY_KEY_REQUIRED` / `IDEMPOTENCY_KEY_REUSED` / `IDEMPOTENCY_IN_PROGRESS` | 到货缺少幂等键、同键异体、同键处理中 |
| `IDEMPOTENCY_NOT_FOUND` | 查询的到货幂等键不存在或不可见 |
| `ARRIVAL_EXCEEDS_PURCHASE` | 累计到货超过采购量 |
| `PRODUCTION_NOT_READY` / `PRODUCTION_ALREADY_EXISTS` / `PRODUCTION_ALREADY_COMPLETED` | 采购未到齐、重复下发、完工后继续报工 |
| `PRODUCTION_QUANTITY_MISMATCH` / `PRODUCTION_FEEDBACK_EXCEEDS_TASK` / `INVALID_SOURCE_PART` | 下发数量不符、报工超量、来源配件非法 |
| `INSPECTION_QUANTITY_MISMATCH` / `UNQUALIFIED_NOT_SUPPORTED` / `DECISION_NOT_SUPPORTED` | 质检数量不符、M 版拒绝不合格、拒绝返工/报废 |
| `INSPECTION_ALREADY_EXISTS` / `INSPECTION_ALREADY_RECORDED` / `INSPECTION_NOT_RECORDED` | 重复下发、重复录入、未录入就决策 |
| `PARTIAL_QUALITY_NOT_SUPPORTED` | 存在不合格仍尝试 PASS |
| `ORDER_NOT_PACKABLE` / `NOTHING_TO_PACK` | 质检未放行 / 可包装量为 0 |
| `PACKING_ALREADY_DISPATCHED` / `PACKING_NOT_DISPATCHED` | 重复下发包装 / 未下发就登记 |
| `PACKING_EXCEEDS_PASSED` / `MULTI_ITEM_NOT_SUPPORTED` | 包装超放行量 / M 版多明细 |
| `ORDER_NOT_SHIPPABLE` / `SHIPMENT_ALREADY_TRIGGERED` / `NOTHING_TO_SHIP` | 包装未完成 / 重复触发发货 / 可发量为 0 |
| `SHIPMENT_NOT_TRIGGERED` / `SHIPMENT_EXCEEDS_REMAINING` | 未触发就发货 / 发货超过可发量 |
| `ORDER_ALREADY_COMPLETED` | 订单完成后继续发货 |
| `STATUS_CHANGE_NOT_ALLOWED` | 直接 PATCH 改状态或撤销（T22） |
| `INVALID_STATUS_TRANSITION` | 业务动作绕过集中状态机（T22 内部守卫） |
| `STOCK_NOT_FOUND` / `STOCK_INSUFFICIENT` | 首次负向调整无库存身份 / 调整后为负 |
| `SOURCE_ORDER_NOT_FOUND` | 成品库存引用的来源订单不存在 |
| `FILE_REQUIRED` / `FILE_FIELD_INVALID` / `FILE_EMPTY` | 附件缺失、字段名错误或空文件 |
| `INVALID_FILE_NAME` | 附件文件名包含路径穿越/分隔符/控制字符 |
| `FILE_TOO_LARGE` | 附件超过配置上限（默认 5 MiB） |
| `UNSUPPORTED_FILE_TYPE` / `MIME_MISMATCH` / `FILE_CONTENT_MISMATCH` | 扩展名、MIME 或 Magic bytes 不合法 |
| `ATTACHMENT_WRITE_FAILED` | 附件写盘失败，可重试 |
| `EXCEPTION_TASK_FORBIDDEN` / `EXCEPTION_TASK_ORDER_MISMATCH` | 异常上报跨部门/非生产角色关联任务、任务不属于订单 |
| `EXCEPTION_DEPARTMENT_REQUIRED` | 生产账号未分配部门，无法加载本部门任务 |
| `INTERNAL_ERROR` | 未预期服务端错误 |
