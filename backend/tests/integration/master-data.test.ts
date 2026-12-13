import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { prisma } from '../../src/common/db.js';
import { seedIdentityData } from '../../src/auth/seed.js';
import { SESSION_COOKIE_NAME, createSession } from '../../src/auth/session.js';
import { resetDatabase, startTestServer, type TestServer } from './helper.js';
import { readJson, type ApiErrorBody, type DataBody } from './http.js';
import type {
  CustomerDto,
  DepartmentDto,
  EmployeeDto,
  MasterDataListBody,
  PartDto,
  SupplierDto,
} from './contracts.js';

let server: TestServer;
let adminCookie: string;
let qcCookie: string;
let proADepartmentId: string;

beforeAll(async () => {
  server = await startTestServer();
});

afterAll(async () => {
  await server.close();
});

beforeEach(async () => {
  await resetDatabase();
  await seedIdentityData(prisma);

  const admin = await prisma.adminUser.findUniqueOrThrow({ where: { email: 'admin@factory.local' } });
  const qc = await prisma.adminUser.findUniqueOrThrow({ where: { email: 'qc@factory.local' } });
  const proA = await prisma.department.findUniqueOrThrow({ where: { code: 'PROD-A' } });
  proADepartmentId = proA.id;

  adminCookie = `${SESSION_COOKIE_NAME}=${(await createSession(admin.id)).token}`;
  qcCookie = `${SESSION_COOKIE_NAME}=${(await createSession(qc.id)).token}`;
});

function api(path: string, init: RequestInit = {}, cookie = adminCookie) {
  return fetch(`${server.baseUrl}/api/v1${path}`, {
    ...init,
    headers: {
      cookie,
      ...(init.body ? { 'content-type': 'application/json' } : {}),
      ...(init.headers ?? {}),
    },
  });
}

async function createCustomer(overrides: Record<string, unknown> = {}) {
  const response = await api('/customers', {
    method: 'POST',
    body: JSON.stringify({ code: 'C-001', name: '华东机械', contactName: '王经理', phone: '13800000001', ...overrides }),
  });
  expect(response.status).toBe(201);
  return (await readJson<DataBody<CustomerDto>>(response)).data;
}

describe('master data authorization', () => {
  it('rejects anonymous callers with 401', async () => {
    const response = await fetch(`${server.baseUrl}/api/v1/customers`);
    expect(response.status).toBe(401);
  });

  it('rejects non-admin roles with 403 even for reads', async () => {
    const response = await api('/customers', {}, qcCookie);
    expect(response.status).toBe(403);
    expect((await readJson<ApiErrorBody>(response)).error.code).toBe('FORBIDDEN');
  });
});

describe('customers', () => {
  it('creates a customer and writes an audit row in the same transaction', async () => {
    const customer = await createCustomer();
    expect(customer).toMatchObject({ code: 'C-001', name: '华东机械', active: true });

    const audit = await prisma.auditLog.findFirstOrThrow({ where: { resourceType: 'Customer', action: 'customer.create' } });
    expect(audit.resourceId).toBe(customer.id);
    expect(audit.result).toBe('SUCCESS');
    expect((audit.after as { code: string }).code).toBe('C-001');
  });

  it('rejects duplicate codes and duplicate names with explicit 409 codes', async () => {
    await createCustomer();

    const duplicateCode = await api('/customers', {
      method: 'POST',
      body: JSON.stringify({ code: 'C-001', name: '另一个客户' }),
    });
    expect(duplicateCode.status).toBe(409);
    expect((await readJson<ApiErrorBody>(duplicateCode)).error.code).toBe('DUPLICATE_CUSTOMER_CODE');

    const duplicateName = await api('/customers', {
      method: 'POST',
      body: JSON.stringify({ code: 'C-002', name: '华东机械' }),
    });
    expect(duplicateName.status).toBe(409);
    expect((await readJson<ApiErrorBody>(duplicateName)).error.code).toBe('DUPLICATE_CUSTOMER_NAME');
  });

  it('lists with search and stable pagination', async () => {
    await createCustomer({ code: 'C-001', name: '华东机械' });
    await createCustomer({ code: 'C-002', name: '西南重工' });
    await createCustomer({ code: 'C-003', name: '华东电子' });

    const search = await api('/customers?search=华东');
    const searchBody = await readJson<MasterDataListBody<CustomerDto>>(search);
    expect(searchBody.data).toHaveLength(2);
    expect(searchBody.pagination).toMatchObject({ page: 1, pageSize: 20, total: 2, totalPages: 1 });

    const page1 = await readJson<MasterDataListBody<CustomerDto>>(
      await api('/customers?page=1&pageSize=2'),
    );
    const page2 = await readJson<MasterDataListBody<CustomerDto>>(
      await api('/customers?page=2&pageSize=2'),
    );
    expect(page1.data).toHaveLength(2);
    expect(page2.data).toHaveLength(1);
    expect(page1.pagination.total).toBe(3);
    const ids = [...page1.data, ...page2.data].map((row: { id: string }) => row.id);
    expect(new Set(ids).size).toBe(3);
  });

  it('updates the name and keeps the previous value in the audit snapshot', async () => {
    const customer = await createCustomer();
    const response = await api(`/customers/${customer.id}`, {
      method: 'PATCH',
      body: JSON.stringify({ name: '华东机械集团' }),
    });
    expect(response.status).toBe(200);
    expect((await readJson<DataBody<CustomerDto>>(response)).data.name).toBe('华东机械集团');

    const audit = await prisma.auditLog.findFirstOrThrow({ where: { action: 'customer.update', resourceId: customer.id } });
    expect((audit.before as { name: string }).name).toBe('华东机械');
    expect((audit.after as { name: string }).name).toBe('华东机械集团');
  });

  it('deactivates instead of deleting, hiding the row from the default list', async () => {
    const customer = await createCustomer();

    const deactivate = await api(`/customers/${customer.id}`, { method: 'DELETE' });
    expect(deactivate.status).toBe(200);
    const body = await readJson<DataBody<CustomerDto>>(deactivate);
    expect(body.data).toMatchObject({ active: false });
    expect(body.data.deletedAt).not.toBeNull();
    expect(await prisma.customer.count({ where: { id: customer.id } })).toBe(1);

    const defaultList = await readJson<MasterDataListBody<CustomerDto>>(await api('/customers'));
    expect(defaultList.data).toHaveLength(0);
    const all = await readJson<MasterDataListBody<CustomerDto>>(
      await api('/customers?includeInactive=true'),
    );
    expect(all.data).toHaveLength(1);

    // DELETE is idempotent: repeating it returns the same inactive row rather than 404.
    const again = await api(`/customers/${customer.id}`, { method: 'DELETE' });
    expect(again.status).toBe(200);
  });

  it('rejects inactive rows on update', async () => {
    const customer = await createCustomer();
    await api(`/customers/${customer.id}`, { method: 'DELETE' });

    const response = await api(`/customers/${customer.id}`, {
      method: 'PATCH',
      body: JSON.stringify({ name: '新名字' }),
    });
    expect(response.status).toBe(409);
    expect((await readJson<ApiErrorBody>(response)).error.code).toBe('MASTER_DATA_INACTIVE');
  });

  it('validates input and pagination bounds', async () => {
    const emptyName = await api('/customers', {
      method: 'POST',
      body: JSON.stringify({ code: 'C-010', name: '   ' }),
    });
    expect(emptyName.status).toBe(400);
    expect((await readJson<ApiErrorBody>(emptyName)).error.code).toBe('VALIDATION_ERROR');

    const badCode = await api('/customers', {
      method: 'POST',
      body: JSON.stringify({ code: '客户 01', name: '合法名称' }),
    });
    expect(badCode.status).toBe(400);

    const badPage = await api('/customers?pageSize=101');
    expect(badPage.status).toBe(400);
  });
});

describe('suppliers', () => {
  it('creates and deactivates a supplier with a unique code', async () => {
    const create = await api('/suppliers', {
      method: 'POST',
      body: JSON.stringify({ code: 'S-001', name: '恒信五金', contactName: '李工', phone: '13900000002' }),
    });
    expect(create.status).toBe(201);
    const supplier = (await readJson<DataBody<SupplierDto>>(create)).data;
    expect(supplier.active).toBe(true);

    const duplicate = await api('/suppliers', {
      method: 'POST',
      body: JSON.stringify({ code: 'S-001', name: '其他五金' }),
    });
    expect(duplicate.status).toBe(409);
    expect((await readJson<ApiErrorBody>(duplicate)).error.code).toBe('DUPLICATE_SUPPLIER_CODE');

    const deactivate = await api(`/suppliers/${supplier.id}`, { method: 'DELETE' });
    expect(deactivate.status).toBe(200);
    expect((await readJson<MasterDataListBody<SupplierDto>>(await api('/suppliers'))).data).toHaveLength(0);
  });
});

describe('parts', () => {
  it('enforces the name/spec business identity, not only the code', async () => {
    const create = await api('/parts', {
      method: 'POST',
      body: JSON.stringify({ code: 'P-001', name: '螺栓', spec: 'M8x30', unit: '个' }),
    });
    expect(create.status).toBe(201);

    const duplicate = await api('/parts', {
      method: 'POST',
      body: JSON.stringify({ code: 'P-002', name: '螺栓', spec: 'M8x30' }),
    });
    expect(duplicate.status).toBe(409);
    expect((await readJson<ApiErrorBody>(duplicate)).error.code).toBe('DUPLICATE_PART_NAME_SPEC');

    const differentSpec = await api('/parts', {
      method: 'POST',
      body: JSON.stringify({ code: 'P-003', name: '螺栓', spec: 'M10x40' }),
    });
    expect(differentSpec.status).toBe(201);

    const search = await readJson<MasterDataListBody<PartDto>>(await api('/parts?search=M10'));
    expect(search.data).toHaveLength(1);
    expect(search.data[0]!.code).toBe('P-003');
  });

  it('deactivates a part and excludes it from future selection by default', async () => {
    const create = await api('/parts', {
      method: 'POST',
      body: JSON.stringify({ code: 'P-010', name: '垫片', spec: 'φ10' }),
    });
    const part = (await readJson<DataBody<PartDto>>(create)).data;

    await api(`/parts/${part.id}`, { method: 'DELETE' });
    expect((await readJson<MasterDataListBody<PartDto>>(await api('/parts'))).data).toHaveLength(0);
    const all = await readJson<MasterDataListBody<PartDto>>(
      await api('/parts?includeInactive=true'),
    );
    expect(all.data).toHaveLength(1);
    expect(all.data[0]!.active).toBe(false);
  });
});

describe('departments', () => {
  it('creates a department and rejects duplicate code/name', async () => {
    const create = await api('/departments', {
      method: 'POST',
      body: JSON.stringify({ code: 'PROD-C', name: '生产三部', category: 'PRODUCTION' }),
    });
    expect(create.status).toBe(201);

    const duplicate = await api('/departments', {
      method: 'POST',
      body: JSON.stringify({ code: 'PROD-C', name: '另一个名字', category: 'PRODUCTION' }),
    });
    expect(duplicate.status).toBe(409);
    expect((await readJson<ApiErrorBody>(duplicate)).error.code).toBe('DUPLICATE_DEPARTMENT_CODE');
  });

  it('refuses to deactivate a department that still has employees or accounts', async () => {
    const department = await prisma.department.findUniqueOrThrow({ where: { code: 'PROD-A' } });
    const response = await api(`/departments/${department.id}`, { method: 'DELETE' });
    expect(response.status).toBe(409);
    const body = await readJson<ApiErrorBody>(response);
    expect(body.error.code).toBe('DEPARTMENT_IN_USE');
    expect(body.error.details).toMatchObject({ employees: 2, users: 1 });
  });

  it('deactivates an empty department and blocks new employees in it', async () => {
    const create = await api('/departments', {
      method: 'POST',
      body: JSON.stringify({ code: 'TEMP', name: '临时部门', category: 'PACKAGING' }),
    });
    const department = (await readJson<DataBody<DepartmentDto>>(create)).data;

    const deactivate = await api(`/departments/${department.id}`, { method: 'DELETE' });
    expect(deactivate.status).toBe(200);
    expect((await readJson<DataBody<DepartmentDto>>(deactivate)).data.active).toBe(false);

    const employee = await api('/employees', {
      method: 'POST',
      body: JSON.stringify({ employeeNo: 'EMP-T-001', name: '测试员工', departmentId: department.id }),
    });
    expect(employee.status).toBe(400);
    expect((await readJson<ApiErrorBody>(employee)).error.code).toBe('INVALID_DEPARTMENT');
  });
});

describe('employees', () => {
  it('creates an employee in an active department and returns the department summary', async () => {
    const response = await api('/employees', {
      method: 'POST',
      body: JSON.stringify({
        employeeNo: 'EMP-PA-099',
        name: '新员工',
        phone: '13700000003',
        departmentId: proADepartmentId,
      }),
    });
    expect(response.status).toBe(201);
    const employee = (await readJson<DataBody<EmployeeDto>>(response)).data;
    expect(employee.department).toMatchObject({ code: 'PROD-A', category: 'PRODUCTION' });
  });

  it('rejects duplicate employee numbers', async () => {
    const response = await api('/employees', {
      method: 'POST',
      body: JSON.stringify({ employeeNo: 'EMP-PA-001', name: '重复工号', departmentId: proADepartmentId }),
    });
    expect(response.status).toBe(409);
    expect((await readJson<ApiErrorBody>(response)).error.code).toBe('DUPLICATE_EMPLOYEE_NO');
  });

  it('filters by department and deactivates without deleting the row', async () => {
    const list = await readJson<MasterDataListBody<EmployeeDto>>(
      await api(`/employees?departmentId=${proADepartmentId}`),
    );
    expect(list.data).toHaveLength(2);
    expect(list.data.every((row) => row.departmentId === proADepartmentId)).toBe(true);

    const employee = list.data[0]!;
    const deactivate = await api(`/employees/${employee.id}`, { method: 'DELETE' });
    expect(deactivate.status).toBe(200);
    expect((await readJson<DataBody<EmployeeDto>>(deactivate)).data.active).toBe(false);

    const after = await readJson<MasterDataListBody<EmployeeDto>>(
      await api(`/employees?departmentId=${proADepartmentId}`),
    );
    expect(after.data).toHaveLength(1);
    const all = await readJson<MasterDataListBody<EmployeeDto>>(
      await api(`/employees?departmentId=${proADepartmentId}&includeInactive=true`),
    );
    expect(all.data).toHaveLength(2);
    expect(await prisma.employee.count({ where: { id: employee.id } })).toBe(1);
  });
});
