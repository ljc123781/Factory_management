import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { prisma } from '../../src/common/db.js';
import { verifyPassword } from '../../src/auth/password.js';
import { DEFAULT_SEED_PASSWORD, seedIdentityData } from '../../src/auth/seed.js';
import { assertDatabaseReachable, resetDatabase } from './helper.js';

beforeAll(async () => {
  await assertDatabaseReachable();
});

beforeEach(async () => {
  await resetDatabase();
});

describe('identity seed', () => {
  it('creates synthetic departments, employees and one account per role', async () => {
    const result = await seedIdentityData(prisma);
    expect(result).toEqual({ departments: 5, employees: 6, users: 6 });

    const departments = await prisma.department.findMany({ orderBy: { code: 'asc' } });
    expect(departments.map((d) => d.category)).toEqual([
      'LOGISTICS',
      'PACKAGING',
      'PRODUCTION',
      'PRODUCTION',
      'QC',
    ]);

    const admin = await prisma.adminUser.findUniqueOrThrow({ where: { email: 'admin@factory.local' } });
    expect(admin.role).toBe('ADMIN');
    expect(admin.departmentId).toBeNull();
    expect(admin.active).toBe(true);
    await expect(verifyPassword(DEFAULT_SEED_PASSWORD, admin.passwordHash)).resolves.toBe(true);

    const proA = await prisma.adminUser.findUniqueOrThrow({ where: { email: 'pro-a@factory.local' } });
    const proB = await prisma.adminUser.findUniqueOrThrow({ where: { email: 'pro-b@factory.local' } });
    expect(proA.role).toBe('PRODUCTION');
    expect(proA.departmentId).not.toBeNull();
    expect(proA.departmentId).not.toBe(proB.departmentId);

    const count = await prisma.employee.count();
    expect(count).toBe(6);
  });

  it('is idempotent and keeps existing passwords by default', async () => {
    await seedIdentityData(prisma);
    const before = await prisma.adminUser.findUniqueOrThrow({ where: { email: 'admin@factory.local' } });

    await seedIdentityData(prisma, { password: 'AnotherPass1!' });

    expect(await prisma.department.count()).toBe(5);
    expect(await prisma.employee.count()).toBe(6);
    expect(await prisma.adminUser.count()).toBe(6);
    const after = await prisma.adminUser.findUniqueOrThrow({ where: { email: 'admin@factory.local' } });
    expect(after.passwordHash).toBe(before.passwordHash);
    await expect(verifyPassword(DEFAULT_SEED_PASSWORD, after.passwordHash)).resolves.toBe(true);
  });

  it('can reset passwords explicitly', async () => {
    await seedIdentityData(prisma);
    await seedIdentityData(prisma, { password: 'AnotherPass1!', resetPasswords: true });
    const admin = await prisma.adminUser.findUniqueOrThrow({ where: { email: 'admin@factory.local' } });
    await expect(verifyPassword('AnotherPass1!', admin.passwordHash)).resolves.toBe(true);
    await expect(verifyPassword(DEFAULT_SEED_PASSWORD, admin.passwordHash)).resolves.toBe(false);
  });
});

describe('identity constraints', () => {
  it('rejects duplicate account emails', async () => {
    await seedIdentityData(prisma);
    await expect(
      prisma.adminUser.create({
        data: { email: 'admin@factory.local', name: '重复', passwordHash: 'x', role: 'ADMIN' },
      }),
    ).rejects.toMatchObject({ code: 'P2002' });
  });

  it('rejects duplicate employee numbers', async () => {
    await seedIdentityData(prisma);
    const department = await prisma.department.findUniqueOrThrow({ where: { code: 'PROD-A' } });
    await expect(
      prisma.employee.create({
        data: { employeeNo: 'EMP-PA-001', name: '重复', departmentId: department.id },
      }),
    ).rejects.toMatchObject({ code: 'P2002' });
  });

  it('rejects duplicate session token hashes', async () => {
    await seedIdentityData(prisma);
    const user = await prisma.adminUser.findUniqueOrThrow({ where: { email: 'logistics@factory.local' } });
    const expiresAt = new Date(Date.now() + 3_600_000);
    await prisma.session.create({ data: { tokenHash: 'same-hash', userId: user.id, expiresAt } });
    await expect(
      prisma.session.create({ data: { tokenHash: 'same-hash', userId: user.id, expiresAt } }),
    ).rejects.toMatchObject({ code: 'P2002' });
  });

  it('refuses to delete a department that still has employees', async () => {
    await seedIdentityData(prisma);
    const department = await prisma.department.findUniqueOrThrow({ where: { code: 'PROD-A' } });
    await expect(prisma.department.delete({ where: { id: department.id } })).rejects.toMatchObject({
      code: 'P2003',
    });
  });

  it('cascades sessions when the account row is deleted', async () => {
    await seedIdentityData(prisma);
    const user = await prisma.adminUser.findUniqueOrThrow({ where: { email: 'logistics@factory.local' } });
    const session = await prisma.session.create({
      data: { tokenHash: 'cascade-hash', userId: user.id, expiresAt: new Date(Date.now() + 3_600_000) },
    });

    await prisma.adminUser.delete({ where: { id: user.id } });

    expect(await prisma.session.count({ where: { id: session.id } })).toBe(0);
  });
});
