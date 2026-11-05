import { PrismaClient, Role, DepartmentCategory } from '@prisma/client';
import { hashPassword } from './password.js';

/**
 * Synthetic demo identities. These are the only accounts the assessment build
 * ships; they contain no real people or customer data. The password is
 * intentionally simple and must be overridden for any real deployment.
 */
export const DEFAULT_SEED_PASSWORD = 'Factory123!';

interface DepartmentSeed {
  code: string;
  name: string;
  category: DepartmentCategory;
}

const DEPARTMENTS: DepartmentSeed[] = [
  { code: 'PROD-A', name: '生产一部', category: DepartmentCategory.PRODUCTION },
  { code: 'PROD-B', name: '生产二部', category: DepartmentCategory.PRODUCTION },
  { code: 'LOG', name: '物流部', category: DepartmentCategory.LOGISTICS },
  { code: 'QC', name: '品控部', category: DepartmentCategory.QC },
  { code: 'PACK', name: '包装部', category: DepartmentCategory.PACKAGING },
];

interface EmployeeSeed {
  employeeNo: string;
  name: string;
  phone: string;
  departmentCode: string;
}

const EMPLOYEES: EmployeeSeed[] = [
  { employeeNo: 'EMP-PA-001', name: '张伟', phone: '13800000001', departmentCode: 'PROD-A' },
  { employeeNo: 'EMP-PA-002', name: '李娜', phone: '13800000002', departmentCode: 'PROD-A' },
  { employeeNo: 'EMP-PB-001', name: '王强', phone: '13800000003', departmentCode: 'PROD-B' },
  { employeeNo: 'EMP-LOG-001', name: '赵敏', phone: '13800000004', departmentCode: 'LOG' },
  { employeeNo: 'EMP-QC-001', name: '陈静', phone: '13800000005', departmentCode: 'QC' },
  { employeeNo: 'EMP-PACK-001', name: '刘洋', phone: '13800000006', departmentCode: 'PACK' },
];

interface UserSeed {
  email: string;
  name: string;
  role: Role;
  departmentCode: string | null;
}

const USERS: UserSeed[] = [
  { email: 'admin@factory.local', name: '系统管理员', role: Role.ADMIN, departmentCode: null },
  { email: 'logistics@factory.local', name: '物流专员', role: Role.LOGISTICS, departmentCode: 'LOG' },
  { email: 'pro-a@factory.local', name: '生产一部员工', role: Role.PRODUCTION, departmentCode: 'PROD-A' },
  { email: 'pro-b@factory.local', name: '生产二部员工', role: Role.PRODUCTION, departmentCode: 'PROD-B' },
  { email: 'qc@factory.local', name: '品控专员', role: Role.QC, departmentCode: 'QC' },
  { email: 'pack@factory.local', name: '包装专员', role: Role.PACKAGING, departmentCode: 'PACK' },
];

export interface SeedIdentityOptions {
  password?: string;
  /** Re-hash and overwrite passwords of accounts that already exist. */
  resetPasswords?: boolean;
}

export interface SeedIdentityResult {
  departments: number;
  employees: number;
  users: number;
}

/**
 * Idempotent seed: safe to run repeatedly against a development database.
 * Departments/employees are upserted by their stable codes; users by email.
 */
export async function seedIdentityData(
  db: PrismaClient,
  options: SeedIdentityOptions = {},
): Promise<SeedIdentityResult> {
  const password = options.password ?? DEFAULT_SEED_PASSWORD;
  const passwordHash = await hashPassword(password);

  return db.$transaction(async (tx) => {
    const departmentIds = new Map<string, string>();
    for (const department of DEPARTMENTS) {
      const row = await tx.department.upsert({
        where: { code: department.code },
        create: { ...department },
        update: { name: department.name, category: department.category, active: true },
      });
      departmentIds.set(department.code, row.id);
    }

    for (const employee of EMPLOYEES) {
      const departmentId = departmentIds.get(employee.departmentCode);
      if (!departmentId) throw new Error(`seed: unknown department ${employee.departmentCode}`);
      await tx.employee.upsert({
        where: { employeeNo: employee.employeeNo },
        create: {
          employeeNo: employee.employeeNo,
          name: employee.name,
          phone: employee.phone,
          departmentId,
        },
        update: {
          name: employee.name,
          phone: employee.phone,
          departmentId,
          active: true,
        },
      });
    }

    for (const user of USERS) {
      const departmentId = user.departmentCode ? departmentIds.get(user.departmentCode) : null;
      if (user.departmentCode && !departmentId) {
        throw new Error(`seed: unknown department ${user.departmentCode}`);
      }
      await tx.adminUser.upsert({
        where: { email: user.email },
        create: {
          email: user.email,
          name: user.name,
          role: user.role,
          departmentId,
          passwordHash,
        },
        update: {
          name: user.name,
          role: user.role,
          departmentId,
          active: true,
          ...(options.resetPasswords ? { passwordHash } : {}),
        },
      });
    }

    return {
      departments: DEPARTMENTS.length,
      employees: EMPLOYEES.length,
      users: USERS.length,
    };
  });
}
