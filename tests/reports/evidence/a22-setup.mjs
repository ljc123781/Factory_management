import { setTimeout as sleep } from 'node:timers/promises';

const API = 'http://127.0.0.1:3000/api/v1';

const ids = {
  customer: '0eede45a-e369-47e2-b3e0-fa758ed57951',
  product: '50e37262-6490-4715-9409-d384064ab6a9',
  raw: '58be32c3-ffc0-4e4a-b921-d56a11ff7d8c',
  supplier: 'f94ad785-10e2-42b4-a3f6-67657e7da7db',
  department: 'd49d20f6-95aa-4b32-bf02-e57fcb682559',
};

async function withRetry(fn, label) {
  let last;
  for (let i = 0; i < 20; i += 1) {
    try {
      return await fn();
    } catch (error) {
      last = error;
      await sleep(500);
    }
  }
  throw new Error(`${label} failed after retries: ${last?.message ?? last}`);
}

async function login(email) {
  const response = await withRetry(
    () =>
      fetch(`${API}/auth/login`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email, password: 'Factory123!' }),
      }),
    `login ${email}`,
  );
  if (!response.ok) throw new Error(`login ${email} -> ${response.status}`);
  return (response.headers.get('set-cookie') ?? '').split(';')[0];
}

async function api(pathname, { method = 'GET', body, cookie, headers = {} } = {}) {
  const response = await withRetry(
    () =>
      fetch(`${API}${pathname}`, {
        method,
        headers: {
          ...(cookie ? { cookie } : {}),
          ...(body ? { 'content-type': 'application/json' } : {}),
          ...headers,
        },
        ...(body ? { body: JSON.stringify(body) } : {}),
      }),
    `${method} ${pathname}`,
  );
  const text = await response.text();
  return { status: response.status, body: text ? JSON.parse(text) : null };
}

const admin = await login('admin@factory.local');
const logistics = await login('logistics@factory.local');
const production = await login('pro-a@factory.local');
const qc = await login('qc@factory.local');
const packing = await login('pack@factory.local');
const stamp = Date.now();

const orderResponse = await api('/orders', {
  method: 'POST',
  cookie: admin,
  body: {
    customerId: ids.customer,
    dueDate: '2026-12-31',
    remark: 'A22 利润口径：采购 120 件，报工 100 件',
    items: [{ partId: ids.product, quantity: 100, unitPriceCents: 1_250 }],
  },
});
if (orderResponse.status !== 201) throw new Error(`create order ${orderResponse.status} ${JSON.stringify(orderResponse.body)}`);
const order = orderResponse.body.data;
const orderItemId = order.items[0].id;

const purchaseResponse = await api(`/orders/${order.id}/purchase-orders`, {
  method: 'POST',
  cookie: admin,
  body: {
    supplierId: ids.supplier,
    items: [{ orderItemId, partId: ids.raw, quantity: 120, unitPriceCents: 210 }],
  },
});
if (purchaseResponse.status !== 201) throw new Error(`create purchase ${purchaseResponse.status}`);
const purchase = purchaseResponse.body.data;

const arrival = await api(`/purchase-items/${purchase.items[0].id}/arrivals`, {
  method: 'POST',
  cookie: logistics,
  headers: { 'idempotency-key': `a22-arrival-${stamp}` },
  body: { quantity: 120 },
});
if (arrival.status !== 201) throw new Error(`arrival ${arrival.status}`);

const taskResponse = await api(`/orders/${order.id}/production-orders`, {
  method: 'POST',
  cookie: admin,
  body: {
    orderItemId,
    departmentId: ids.department,
    processName: 'A22 工序',
    quantity: 100,
    processUnitPriceCents: 120,
    unitPriceVisible: true,
  },
});
if (taskResponse.status !== 201) throw new Error(`dispatch production ${taskResponse.status}`);
const task = taskResponse.body.data;

const feedback = await api(`/production-orders/${task.id}/feedbacks`, {
  method: 'POST',
  cookie: production,
  headers: { 'idempotency-key': `a22-feedback-${stamp}` },
  body: { quantity: 100 },
});
if (feedback.status !== 201) throw new Error(`feedback ${feedback.status}`);

const inspectionResponse = await api(`/orders/${order.id}/inspections`, {
  method: 'POST',
  cookie: admin,
  body: { productionOrderId: task.id, quantity: 100 },
});
if (inspectionResponse.status !== 201) throw new Error(`dispatch qc ${inspectionResponse.status}`);
const inspection = inspectionResponse.body.data;

const result = await api(`/inspections/${inspection.id}/results`, {
  method: 'POST',
  cookie: qc,
  body: { inspectedQuantity: 100, qualifiedQuantity: 100, unqualifiedQuantity: 0 },
});
if (result.status !== 201) throw new Error(`qc result ${result.status}`);

const pass = await api(`/inspections/${inspection.id}/decision`, {
  method: 'POST',
  cookie: admin,
  body: { decision: 'PASS' },
});
if (pass.status !== 200) throw new Error(`qc pass ${pass.status}`);

const dispatchPacking = await api(`/orders/${order.id}/dispatch-packing`, {
  method: 'POST',
  cookie: admin,
});
if (dispatchPacking.status !== 200) throw new Error(`dispatch packing ${dispatchPacking.status}`);

const pack = await api(`/orders/${order.id}/packing-records`, {
  method: 'POST',
  cookie: packing,
  headers: { 'idempotency-key': `a22-pack-${stamp}` },
  body: { quantity: 100 },
});
if (pack.status !== 201) throw new Error(`packing ${pack.status}`);

const trigger = await api(`/orders/${order.id}/trigger-shipment`, {
  method: 'POST',
  cookie: admin,
});
if (trigger.status !== 200) throw new Error(`trigger shipment ${trigger.status}`);

const ship = await api(`/orders/${order.id}/shipments`, {
  method: 'POST',
  cookie: logistics,
  headers: { 'idempotency-key': `a22-ship-${stamp}` },
  body: { quantity: 100 },
});
if (ship.status !== 201) throw new Error(`shipment ${ship.status}`);

console.log(JSON.stringify({ orderId: order.id, orderNo: order.orderNo }));
