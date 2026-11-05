import { PrismaClient } from '@prisma/client';
import { config } from '../src/config.js';
import { DEFAULT_SEED_PASSWORD, seedIdentityData } from '../src/auth/seed.js';

if (config.isTest && process.env.SEED_ALLOW_TEST !== '1') {
  console.error('[seed] refusing to seed the test database; set SEED_ALLOW_TEST=1 to override.');
  process.exit(1);
}

const resetPasswords = process.argv.includes('--reset-passwords');
const password = process.env.SEED_PASSWORD ?? DEFAULT_SEED_PASSWORD;
// Changing the demo password is only effective together with --reset-passwords
// for accounts that already exist.
const db = new PrismaClient({ datasourceUrl: config.databaseUrl });

try {
  const result = await seedIdentityData(db, { password, resetPasswords });
  console.log(
    `[seed] ${config.databaseUrl.replace(/\/\/[^@]+@/, '//***@')} -> ` +
      `${result.departments} departments, ${result.employees} employees, ${result.users} users`,
  );
  if (!resetPasswords) {
    console.log('[seed] existing passwords were preserved; use --reset-passwords to reset them.');
  }
} catch (error) {
  console.error('[seed] failed:', error);
  process.exitCode = 1;
} finally {
  await db.$disconnect();
}
