import type { Role } from './types';

export const ROLE_LABELS: Record<Role, string> = {
  ADMIN: '管理员',
  LOGISTICS: '物流',
  PRODUCTION: '生产',
  QC: '品控',
  PACKAGING: '包装',
};

const TABLET_HOME: Partial<Record<Role, string>> = {
  LOGISTICS: '/tablet/logistics',
  PRODUCTION: '/tablet/production',
  QC: '/tablet/qc',
  PACKAGING: '/tablet/packing',
};

/** Where a signed-in user belongs after login; admins land on the dashboard. */
export function homePath(role: Role): string {
  return role === 'ADMIN' ? '/admin' : (TABLET_HOME[role] ?? '/login');
}

export function tabletPath(role: Role): string | null {
  return TABLET_HOME[role] ?? null;
}

/** Mirrors the route guards so a deep link after login never bounces twice. */
export function canAccessPath(role: Role, path: string): boolean {
  if (role === 'ADMIN') return path === '/' || path.startsWith('/admin') || path.startsWith('/tablet');
  const own = TABLET_HOME[role];
  return !!own && (path === own || path.startsWith(`${own}/`));
}
