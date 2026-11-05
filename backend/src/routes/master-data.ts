import { Prisma } from '@prisma/client';
import type { FastifyPluginAsync, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { writeAudit } from '../common/audit.js';
import { prisma } from '../common/db.js';
import { AppError, badRequest, conflict, notFound } from '../common/errors.js';
import { authenticate, requireRole } from '../auth/guards.js';
import type { AuthSession } from '../auth/session.js';

/**
 * Master data (R02): customers, suppliers, parts, departments and employees.
 *
 * Rules enforced here, not only in the UI:
 * - codes / business identities are unique and conflicts are explicit 409s;
 * - rows are never physically deleted; DELETE means soft deactivation;
 * - a department that still has employees or accounts cannot be deactivated;
 * - every write is audited in the same transaction.
 */

const codeSchema = z
  .string()
  .trim()
  .min(1, '编码不能为空')
  .max(40, '编码最多 40 个字符')
  .regex(/^[A-Za-z0-9][A-Za-z0-9._-]*$/, '编码只能包含字母、数字、点、下划线或短横线');

const nameSchema = z.string().trim().min(1, '名称不能为空').max(100, '名称最多 100 个字符');
const phoneSchema = z.string().trim().max(40, '联系方式最多 40 个字符').nullable().optional();
const contactSchema = z.string().trim().max(60, '联系人最多 60 个字符').nullable().optional();
const specSchema = z.string().trim().min(1, '规格不能为空').max(100, '规格最多 100 个字符');
const unitSchema = z.string().trim().max(20, '单位最多 20 个字符').nullable().optional();
const idSchema = z.string().uuid('资源 ID 不合法');
const categorySchema = z.enum(['PRODUCTION', 'LOGISTICS', 'QC', 'PACKAGING']);

const listQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
  search: z.string().trim().max(100).optional(),
  includeInactive: z.enum(['true', 'false']).optional(),
});

const customerCreateSchema = z.object({
  code: codeSchema,
  name: nameSchema,
  contactName: contactSchema,
  phone: phoneSchema,
});
const customerUpdateSchema = z
  .object({ name: nameSchema.optional(), contactName: contactSchema, phone: phoneSchema })
  .refine((value) => Object.keys(value).length > 0, { message: '至少提供一个要修改的字段' });

const supplierCreateSchema = customerCreateSchema;
const supplierUpdateSchema = customerUpdateSchema;

const partCreateSchema = z.object({
  code: codeSchema,
  name: nameSchema,
  spec: specSchema,
  unit: unitSchema,
});
const partUpdateSchema = z
  .object({ name: nameSchema.optional(), spec: specSchema.optional(), unit: unitSchema })
  .refine((value) => Object.keys(value).length > 0, { message: '至少提供一个要修改的字段' });

const departmentCreateSchema = z.object({ code: codeSchema, name: nameSchema, category: categorySchema });
const departmentUpdateSchema = z
  .object({ name: nameSchema.optional() })
  .refine((value) => Object.keys(value).length > 0, { message: '至少提供一个要修改的字段' });

const employeeCreateSchema = z.object({
  employeeNo: codeSchema,
  name: nameSchema,
  phone: phoneSchema,
  departmentId: idSchema,
});
const employeeUpdateSchema = z
  .object({ name: nameSchema.optional(), phone: phoneSchema, departmentId: idSchema.optional() })
  .refine((value) => Object.keys(value).length > 0, { message: '至少提供一个要修改的字段' });

type ListQuery = z.infer<typeof listQuerySchema>;

function listArgs(query: ListQuery) {
  const includeInactive = query.includeInactive === 'true';
  return {
    includeInactive,
    skip: (query.page - 1) * query.pageSize,
    take: query.pageSize,
    search: query.search,
  };
}

function listResponse<T>(data: T[], total: number, query: ListQuery) {
  return {
    data,
    pagination: {
      page: query.page,
      pageSize: query.pageSize,
      total,
      totalPages: Math.ceil(total / query.pageSize),
    },
  };
}

function activeState(includeInactive: boolean) {
  return includeInactive ? {} : { active: true, deletedAt: null };
}

function session(request: FastifyRequest): AuthSession {
  if (!request.auth) throw new AppError('UNAUTHENTICATED', 401, '请先登录');
  return request.auth;
}

function idParam(request: FastifyRequest): string {
  return idSchema.parse((request.params as { id?: unknown }).id);
}

/**
 * Prisma reports every unique violation as P2002; translate known targets into
 * stable business codes so the UI can explain exactly which field conflicts.
 */
function mapUniqueViolation(
  error: unknown,
  targets: Record<string, { code: string; message: string }>,
): never {
  if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
    const raw = error.meta?.target;
    const fields = Array.isArray(raw) ? raw.map(String) : typeof raw === 'string' ? [raw] : [];
    const key = fields.join('_');
    const mapped = targets[key] ?? targets[fields[0] ?? ''] ?? targets.default;
    if (mapped) throw conflict(mapped.code, mapped.message, { fields });
  }
  throw error;
}

const CUSTOMER_UNIQUE = {
  Customer_code_key: { code: 'DUPLICATE_CUSTOMER_CODE', message: '客户编码已存在' },
  Customer_name_key: { code: 'DUPLICATE_CUSTOMER_NAME', message: '客户名称已存在' },
  code: { code: 'DUPLICATE_CUSTOMER_CODE', message: '客户编码已存在' },
  name: { code: 'DUPLICATE_CUSTOMER_NAME', message: '客户名称已存在' },
};

const SUPPLIER_UNIQUE = {
  Supplier_code_key: { code: 'DUPLICATE_SUPPLIER_CODE', message: '供应商编码已存在' },
  Supplier_name_key: { code: 'DUPLICATE_SUPPLIER_NAME', message: '供应商名称已存在' },
  code: { code: 'DUPLICATE_SUPPLIER_CODE', message: '供应商编码已存在' },
  name: { code: 'DUPLICATE_SUPPLIER_NAME', message: '供应商名称已存在' },
};

const PART_UNIQUE = {
  Part_code_key: { code: 'DUPLICATE_PART_CODE', message: '配件编码已存在' },
  Part_name_spec_key: { code: 'DUPLICATE_PART_NAME_SPEC', message: '相同名称和规格的配件已存在' },
  code: { code: 'DUPLICATE_PART_CODE', message: '配件编码已存在' },
  name_spec: { code: 'DUPLICATE_PART_NAME_SPEC', message: '相同名称和规格的配件已存在' },
};

const DEPARTMENT_UNIQUE = {
  Department_code_key: { code: 'DUPLICATE_DEPARTMENT_CODE', message: '部门编码已存在' },
  Department_name_key: { code: 'DUPLICATE_DEPARTMENT_NAME', message: '部门名称已存在' },
  code: { code: 'DUPLICATE_DEPARTMENT_CODE', message: '部门编码已存在' },
  name: { code: 'DUPLICATE_DEPARTMENT_NAME', message: '部门名称已存在' },
};

const EMPLOYEE_UNIQUE = {
  Employee_employeeNo_key: { code: 'DUPLICATE_EMPLOYEE_NO', message: '员工工号已存在' },
  employeeNo: { code: 'DUPLICATE_EMPLOYEE_NO', message: '员工工号已存在' },
};

function customerView(row: {
  id: string;
  code: string;
  name: string;
  contactName: string | null;
  phone: string | null;
  active: boolean;
  deletedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}) {
  return { ...row };
}

function supplierView(row: {
  id: string;
  code: string;
  name: string;
  contactName: string | null;
  phone: string | null;
  active: boolean;
  deletedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}) {
  return { ...row };
}

function partView(row: {
  id: string;
  code: string;
  name: string;
  spec: string;
  unit: string | null;
  active: boolean;
  deletedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}) {
  return { ...row };
}

function departmentView(row: {
  id: string;
  code: string;
  name: string;
  category: string;
  active: boolean;
  deletedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}) {
  return { ...row };
}

function employeeView(row: {
  id: string;
  employeeNo: string;
  name: string;
  phone: string | null;
  departmentId: string;
  active: boolean;
  deletedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
  department?: { id: string; code: string; name: string; category: string } | null;
}) {
  const { department, ...rest } = row;
  return { ...rest, department: department ?? null };
}

async function requireActiveDepartment(departmentId: string) {
  const department = await prisma.department.findFirst({
    where: { id: departmentId, active: true, deletedAt: null },
  });
  if (!department) throw badRequest('INVALID_DEPARTMENT', '部门不存在或已停用');
  return department;
}

const adminOnly = [authenticate, requireRole('ADMIN')];

export const masterDataRoutes: FastifyPluginAsync = async (app) => {
  // ---------------------------------------------------------------- customers
  app.get('/api/v1/customers', { preHandler: adminOnly }, async (request) => {
    const query = listQuerySchema.parse(request.query);
    const args = listArgs(query);
    const where: Prisma.CustomerWhereInput = {
      ...activeState(args.includeInactive),
      ...(args.search
        ? {
            OR: [
              { code: { contains: args.search, mode: 'insensitive' } },
              { name: { contains: args.search, mode: 'insensitive' } },
              { contactName: { contains: args.search, mode: 'insensitive' } },
              { phone: { contains: args.search, mode: 'insensitive' } },
            ],
          }
        : {}),
    };
    const [rows, total] = await Promise.all([
      prisma.customer.findMany({ where, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], skip: args.skip, take: args.take }),
      prisma.customer.count({ where }),
    ]);
    return listResponse(rows.map(customerView), total, query);
  });

  app.get('/api/v1/customers/:id', { preHandler: adminOnly }, async (request) => {
    const row = await prisma.customer.findUnique({ where: { id: idParam(request) } });
    if (!row) throw notFound('客户不存在');
    return { data: customerView(row) };
  });

  app.post('/api/v1/customers', { preHandler: adminOnly }, async (request, reply) => {
    const body = customerCreateSchema.parse(request.body);
    const actor = session(request).user;
    try {
      const row = await prisma.$transaction(async (tx) => {
        const created = await tx.customer.create({ data: body });
        await writeAudit(tx, {
          actorId: actor.id,
          action: 'customer.create',
          resourceType: 'Customer',
          resourceId: created.id,
          requestId: request.id,
          result: 'SUCCESS',
          after: customerView(created),
        });
        return created;
      });
      return reply.code(201).send({ data: customerView(row) });
    } catch (error) {
      mapUniqueViolation(error, CUSTOMER_UNIQUE);
    }
  });

  app.patch('/api/v1/customers/:id', { preHandler: adminOnly }, async (request) => {
    const id = idParam(request);
    const body = customerUpdateSchema.parse(request.body);
    const actor = session(request).user;
    const existing = await prisma.customer.findUnique({ where: { id } });
    if (!existing) throw notFound('客户不存在');
    if (!existing.active) throw conflict('MASTER_DATA_INACTIVE', '客户已停用，不能修改');

    try {
      const row = await prisma.$transaction(async (tx) => {
        const updated = await tx.customer.update({ where: { id }, data: body });
        await writeAudit(tx, {
          actorId: actor.id,
          action: 'customer.update',
          resourceType: 'Customer',
          resourceId: id,
          requestId: request.id,
          result: 'SUCCESS',
          before: customerView(existing),
          after: customerView(updated),
        });
        return updated;
      });
      return { data: customerView(row) };
    } catch (error) {
      mapUniqueViolation(error, CUSTOMER_UNIQUE);
    }
  });

  app.delete('/api/v1/customers/:id', { preHandler: adminOnly }, async (request) => {
    const id = idParam(request);
    const actor = session(request).user;
    const existing = await prisma.customer.findUnique({ where: { id } });
    if (!existing) throw notFound('客户不存在');
    if (existing.deletedAt) return { data: customerView(existing) };

    const row = await prisma.$transaction(async (tx) => {
      const updated = await tx.customer.update({ where: { id }, data: { active: false, deletedAt: new Date() } });
      await writeAudit(tx, {
        actorId: actor.id,
        action: 'customer.deactivate',
        resourceType: 'Customer',
        resourceId: id,
        requestId: request.id,
        result: 'SUCCESS',
        before: customerView(existing),
        after: customerView(updated),
      });
      return updated;
    });
    return { data: customerView(row) };
  });

  // ---------------------------------------------------------------- suppliers
  app.get('/api/v1/suppliers', { preHandler: adminOnly }, async (request) => {
    const query = listQuerySchema.parse(request.query);
    const args = listArgs(query);
    const where: Prisma.SupplierWhereInput = {
      ...activeState(args.includeInactive),
      ...(args.search
        ? {
            OR: [
              { code: { contains: args.search, mode: 'insensitive' } },
              { name: { contains: args.search, mode: 'insensitive' } },
              { contactName: { contains: args.search, mode: 'insensitive' } },
              { phone: { contains: args.search, mode: 'insensitive' } },
            ],
          }
        : {}),
    };
    const [rows, total] = await Promise.all([
      prisma.supplier.findMany({ where, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], skip: args.skip, take: args.take }),
      prisma.supplier.count({ where }),
    ]);
    return listResponse(rows.map(supplierView), total, query);
  });

  app.get('/api/v1/suppliers/:id', { preHandler: adminOnly }, async (request) => {
    const row = await prisma.supplier.findUnique({ where: { id: idParam(request) } });
    if (!row) throw notFound('供应商不存在');
    return { data: supplierView(row) };
  });

  app.post('/api/v1/suppliers', { preHandler: adminOnly }, async (request, reply) => {
    const body = supplierCreateSchema.parse(request.body);
    const actor = session(request).user;
    try {
      const row = await prisma.$transaction(async (tx) => {
        const created = await tx.supplier.create({ data: body });
        await writeAudit(tx, {
          actorId: actor.id,
          action: 'supplier.create',
          resourceType: 'Supplier',
          resourceId: created.id,
          requestId: request.id,
          result: 'SUCCESS',
          after: supplierView(created),
        });
        return created;
      });
      return reply.code(201).send({ data: supplierView(row) });
    } catch (error) {
      mapUniqueViolation(error, SUPPLIER_UNIQUE);
    }
  });

  app.patch('/api/v1/suppliers/:id', { preHandler: adminOnly }, async (request) => {
    const id = idParam(request);
    const body = supplierUpdateSchema.parse(request.body);
    const actor = session(request).user;
    const existing = await prisma.supplier.findUnique({ where: { id } });
    if (!existing) throw notFound('供应商不存在');
    if (!existing.active) throw conflict('MASTER_DATA_INACTIVE', '供应商已停用，不能修改');

    try {
      const row = await prisma.$transaction(async (tx) => {
        const updated = await tx.supplier.update({ where: { id }, data: body });
        await writeAudit(tx, {
          actorId: actor.id,
          action: 'supplier.update',
          resourceType: 'Supplier',
          resourceId: id,
          requestId: request.id,
          result: 'SUCCESS',
          before: supplierView(existing),
          after: supplierView(updated),
        });
        return updated;
      });
      return { data: supplierView(row) };
    } catch (error) {
      mapUniqueViolation(error, SUPPLIER_UNIQUE);
    }
  });

  app.delete('/api/v1/suppliers/:id', { preHandler: adminOnly }, async (request) => {
    const id = idParam(request);
    const actor = session(request).user;
    const existing = await prisma.supplier.findUnique({ where: { id } });
    if (!existing) throw notFound('供应商不存在');
    if (existing.deletedAt) return { data: supplierView(existing) };

    const row = await prisma.$transaction(async (tx) => {
      const updated = await tx.supplier.update({ where: { id }, data: { active: false, deletedAt: new Date() } });
      await writeAudit(tx, {
        actorId: actor.id,
        action: 'supplier.deactivate',
        resourceType: 'Supplier',
        resourceId: id,
        requestId: request.id,
        result: 'SUCCESS',
        before: supplierView(existing),
        after: supplierView(updated),
      });
      return updated;
    });
    return { data: supplierView(row) };
  });

  // -------------------------------------------------------------------- parts
  app.get('/api/v1/parts', { preHandler: adminOnly }, async (request) => {
    const query = listQuerySchema.parse(request.query);
    const args = listArgs(query);
    const where: Prisma.PartWhereInput = {
      ...activeState(args.includeInactive),
      ...(args.search
        ? {
            OR: [
              { code: { contains: args.search, mode: 'insensitive' } },
              { name: { contains: args.search, mode: 'insensitive' } },
              { spec: { contains: args.search, mode: 'insensitive' } },
            ],
          }
        : {}),
    };
    const [rows, total] = await Promise.all([
      prisma.part.findMany({ where, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], skip: args.skip, take: args.take }),
      prisma.part.count({ where }),
    ]);
    return listResponse(rows.map(partView), total, query);
  });

  app.get('/api/v1/parts/:id', { preHandler: adminOnly }, async (request) => {
    const row = await prisma.part.findUnique({ where: { id: idParam(request) } });
    if (!row) throw notFound('配件不存在');
    return { data: partView(row) };
  });

  app.post('/api/v1/parts', { preHandler: adminOnly }, async (request, reply) => {
    const body = partCreateSchema.parse(request.body);
    const actor = session(request).user;
    try {
      const row = await prisma.$transaction(async (tx) => {
        const created = await tx.part.create({ data: body });
        await writeAudit(tx, {
          actorId: actor.id,
          action: 'part.create',
          resourceType: 'Part',
          resourceId: created.id,
          requestId: request.id,
          result: 'SUCCESS',
          after: partView(created),
        });
        return created;
      });
      return reply.code(201).send({ data: partView(row) });
    } catch (error) {
      mapUniqueViolation(error, PART_UNIQUE);
    }
  });

  app.patch('/api/v1/parts/:id', { preHandler: adminOnly }, async (request) => {
    const id = idParam(request);
    const body = partUpdateSchema.parse(request.body);
    const actor = session(request).user;
    const existing = await prisma.part.findUnique({ where: { id } });
    if (!existing) throw notFound('配件不存在');
    if (!existing.active) throw conflict('MASTER_DATA_INACTIVE', '配件已停用，不能修改');

    try {
      const row = await prisma.$transaction(async (tx) => {
        const updated = await tx.part.update({ where: { id }, data: body });
        await writeAudit(tx, {
          actorId: actor.id,
          action: 'part.update',
          resourceType: 'Part',
          resourceId: id,
          requestId: request.id,
          result: 'SUCCESS',
          before: partView(existing),
          after: partView(updated),
        });
        return updated;
      });
      return { data: partView(row) };
    } catch (error) {
      mapUniqueViolation(error, PART_UNIQUE);
    }
  });

  app.delete('/api/v1/parts/:id', { preHandler: adminOnly }, async (request) => {
    const id = idParam(request);
    const actor = session(request).user;
    const existing = await prisma.part.findUnique({ where: { id } });
    if (!existing) throw notFound('配件不存在');
    if (existing.deletedAt) return { data: partView(existing) };

    const row = await prisma.$transaction(async (tx) => {
      const updated = await tx.part.update({ where: { id }, data: { active: false, deletedAt: new Date() } });
      await writeAudit(tx, {
        actorId: actor.id,
        action: 'part.deactivate',
        resourceType: 'Part',
        resourceId: id,
        requestId: request.id,
        result: 'SUCCESS',
        before: partView(existing),
        after: partView(updated),
      });
      return updated;
    });
    return { data: partView(row) };
  });

  // -------------------------------------------------------------- departments
  app.get('/api/v1/departments', { preHandler: adminOnly }, async (request) => {
    const query = listQuerySchema.parse(request.query);
    const args = listArgs(query);
    const where: Prisma.DepartmentWhereInput = {
      ...activeState(args.includeInactive),
      ...(args.search
        ? {
            OR: [
              { code: { contains: args.search, mode: 'insensitive' } },
              { name: { contains: args.search, mode: 'insensitive' } },
            ],
          }
        : {}),
    };
    const [rows, total] = await Promise.all([
      prisma.department.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: args.skip,
        take: args.take,
      }),
      prisma.department.count({ where }),
    ]);
    return listResponse(rows.map(departmentView), total, query);
  });

  app.get('/api/v1/departments/:id', { preHandler: adminOnly }, async (request) => {
    const row = await prisma.department.findUnique({ where: { id: idParam(request) } });
    if (!row) throw notFound('部门不存在');
    return { data: departmentView(row) };
  });

  app.post('/api/v1/departments', { preHandler: adminOnly }, async (request, reply) => {
    const body = departmentCreateSchema.parse(request.body);
    const actor = session(request).user;
    try {
      const row = await prisma.$transaction(async (tx) => {
        const created = await tx.department.create({ data: body });
        await writeAudit(tx, {
          actorId: actor.id,
          action: 'department.create',
          resourceType: 'Department',
          resourceId: created.id,
          requestId: request.id,
          result: 'SUCCESS',
          after: departmentView(created),
        });
        return created;
      });
      return reply.code(201).send({ data: departmentView(row) });
    } catch (error) {
      mapUniqueViolation(error, DEPARTMENT_UNIQUE);
    }
  });

  app.patch('/api/v1/departments/:id', { preHandler: adminOnly }, async (request) => {
    const id = idParam(request);
    const body = departmentUpdateSchema.parse(request.body);
    const actor = session(request).user;
    const existing = await prisma.department.findUnique({ where: { id } });
    if (!existing) throw notFound('部门不存在');
    if (!existing.active) throw conflict('MASTER_DATA_INACTIVE', '部门已停用，不能修改');

    try {
      const row = await prisma.$transaction(async (tx) => {
        const updated = await tx.department.update({ where: { id }, data: body });
        await writeAudit(tx, {
          actorId: actor.id,
          action: 'department.update',
          resourceType: 'Department',
          resourceId: id,
          requestId: request.id,
          result: 'SUCCESS',
          before: departmentView(existing),
          after: departmentView(updated),
        });
        return updated;
      });
      return { data: departmentView(row) };
    } catch (error) {
      mapUniqueViolation(error, DEPARTMENT_UNIQUE);
    }
  });

  app.delete('/api/v1/departments/:id', { preHandler: adminOnly }, async (request) => {
    const id = idParam(request);
    const actor = session(request).user;
    const existing = await prisma.department.findUnique({ where: { id } });
    if (!existing) throw notFound('部门不存在');
    if (existing.deletedAt) return { data: departmentView(existing) };

    const [employees, users] = await Promise.all([
      prisma.employee.count({ where: { departmentId: id } }),
      prisma.adminUser.count({ where: { departmentId: id } }),
    ]);
    if (employees > 0 || users > 0) {
      throw conflict('DEPARTMENT_IN_USE', '部门仍有员工或账号，不能停用', { employees, users });
    }

    const row = await prisma.$transaction(async (tx) => {
      const updated = await tx.department.update({ where: { id }, data: { active: false, deletedAt: new Date() } });
      await writeAudit(tx, {
        actorId: actor.id,
        action: 'department.deactivate',
        resourceType: 'Department',
        resourceId: id,
        requestId: request.id,
        result: 'SUCCESS',
        before: departmentView(existing),
        after: departmentView(updated),
      });
      return updated;
    });
    return { data: departmentView(row) };
  });

  // ---------------------------------------------------------------- employees
  app.get('/api/v1/employees', { preHandler: adminOnly }, async (request) => {
    const query = listQuerySchema.parse(request.query);
    const args = listArgs(query);
    const departmentId = z.string().uuid().optional().parse((request.query as { departmentId?: unknown }).departmentId);
    const where: Prisma.EmployeeWhereInput = {
      ...activeState(args.includeInactive),
      ...(departmentId ? { departmentId } : {}),
      ...(args.search
        ? {
            OR: [
              { employeeNo: { contains: args.search, mode: 'insensitive' } },
              { name: { contains: args.search, mode: 'insensitive' } },
              { phone: { contains: args.search, mode: 'insensitive' } },
            ],
          }
        : {}),
    };
    const [rows, total] = await Promise.all([
      prisma.employee.findMany({
        where,
        include: { department: { select: { id: true, code: true, name: true, category: true } } },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: args.skip,
        take: args.take,
      }),
      prisma.employee.count({ where }),
    ]);
    return listResponse(rows.map(employeeView), total, query);
  });

  app.get('/api/v1/employees/:id', { preHandler: adminOnly }, async (request) => {
    const row = await prisma.employee.findUnique({
      where: { id: idParam(request) },
      include: { department: { select: { id: true, code: true, name: true, category: true } } },
    });
    if (!row) throw notFound('员工不存在');
    return { data: employeeView(row) };
  });

  app.post('/api/v1/employees', { preHandler: adminOnly }, async (request, reply) => {
    const body = employeeCreateSchema.parse(request.body);
    await requireActiveDepartment(body.departmentId);
    const actor = session(request).user;
    try {
      const row = await prisma.$transaction(async (tx) => {
        const created = await tx.employee.create({ data: body });
        const withDepartment = await tx.employee.findUniqueOrThrow({
          where: { id: created.id },
          include: { department: { select: { id: true, code: true, name: true, category: true } } },
        });
        await writeAudit(tx, {
          actorId: actor.id,
          action: 'employee.create',
          resourceType: 'Employee',
          resourceId: created.id,
          requestId: request.id,
          result: 'SUCCESS',
          after: employeeView(withDepartment),
        });
        return withDepartment;
      });
      return reply.code(201).send({ data: employeeView(row) });
    } catch (error) {
      mapUniqueViolation(error, EMPLOYEE_UNIQUE);
    }
  });

  app.patch('/api/v1/employees/:id', { preHandler: adminOnly }, async (request) => {
    const id = idParam(request);
    const body = employeeUpdateSchema.parse(request.body);
    const actor = session(request).user;
    const existing = await prisma.employee.findUnique({
      where: { id },
      include: { department: { select: { id: true, code: true, name: true, category: true } } },
    });
    if (!existing) throw notFound('员工不存在');
    if (!existing.active) throw conflict('MASTER_DATA_INACTIVE', '员工已停用，不能修改');
    if (body.departmentId) await requireActiveDepartment(body.departmentId);

    const row = await prisma.$transaction(async (tx) => {
      await tx.employee.update({ where: { id }, data: body });
      const updated = await tx.employee.findUniqueOrThrow({
        where: { id },
        include: { department: { select: { id: true, code: true, name: true, category: true } } },
      });
      await writeAudit(tx, {
        actorId: actor.id,
        action: 'employee.update',
        resourceType: 'Employee',
        resourceId: id,
        requestId: request.id,
        result: 'SUCCESS',
        before: employeeView(existing),
        after: employeeView(updated),
      });
      return updated;
    });
    return { data: employeeView(row) };
  });

  app.delete('/api/v1/employees/:id', { preHandler: adminOnly }, async (request) => {
    const id = idParam(request);
    const actor = session(request).user;
    const existing = await prisma.employee.findUnique({
      where: { id },
      include: { department: { select: { id: true, code: true, name: true, category: true } } },
    });
    if (!existing) throw notFound('员工不存在');
    if (existing.deletedAt) return { data: employeeView(existing) };

    const row = await prisma.$transaction(async (tx) => {
      await tx.employee.update({ where: { id }, data: { active: false, deletedAt: new Date() } });
      const updated = await tx.employee.findUniqueOrThrow({
        where: { id },
        include: { department: { select: { id: true, code: true, name: true, category: true } } },
      });
      await writeAudit(tx, {
        actorId: actor.id,
        action: 'employee.deactivate',
        resourceType: 'Employee',
        resourceId: id,
        requestId: request.id,
        result: 'SUCCESS',
        before: employeeView(existing),
        after: employeeView(updated),
      });
      return updated;
    });
    return { data: employeeView(row) };
  });
};
