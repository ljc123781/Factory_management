export type Role = 'ADMIN' | 'LOGISTICS' | 'PRODUCTION' | 'QC' | 'PACKAGING';

export type DepartmentCategory = 'PRODUCTION' | 'LOGISTICS' | 'QC' | 'PACKAGING';

export interface AuthDepartment {
  id: string;
  code: string;
  name: string;
  category: DepartmentCategory;
}

export interface AuthUser {
  id: string;
  email: string;
  name: string;
  role: Role;
  department: AuthDepartment | null;
}

export interface MeResponse {
  user: AuthUser;
  expiresAt: string;
}

export interface LoginInput {
  email: string;
  password: string;
}
