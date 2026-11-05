import { DepartmentCategory, Role } from '@prisma/client';

/**
 * Non-admin roles are scoped to one department category. ADMIN is global and
 * may or may not be attached to a department.
 */
const REQUIRED_CATEGORY: Record<Role, DepartmentCategory | null> = {
  [Role.ADMIN]: null,
  [Role.LOGISTICS]: DepartmentCategory.LOGISTICS,
  [Role.PRODUCTION]: DepartmentCategory.PRODUCTION,
  [Role.QC]: DepartmentCategory.QC,
  [Role.PACKAGING]: DepartmentCategory.PACKAGING,
};

export interface RoleDepartment {
  category: DepartmentCategory;
  active: boolean;
}

/**
 * Enforce the cross-table rule the database cannot express: a site account must
 * belong to an active department of the matching category. Without this check a
 * QC account could be attached to a production department and see the wrong work.
 */
export function departmentMatchesRole(role: Role, department: RoleDepartment | null | undefined): boolean {
  const required = REQUIRED_CATEGORY[role];
  if (required === null) return true;
  if (!department || !department.active) return false;
  return department.category === required;
}

export function isSiteRole(role: Role): boolean {
  return role !== Role.ADMIN;
}
