import { PrismaClient } from '@prisma/client';
import { config } from '../src/config.js';
import { DEFAULT_SEED_PASSWORD, seedIdentityData } from '../src/auth/seed.js';

const databaseName = decodeURIComponent(new URL(config.databaseUrl).pathname.replace(/^\//, ''));

if (config.isTest && process.env.SEED_ALLOW_TEST !== '1') {
  console.error('[seed] refusing to seed the test database; set SEED_ALLOW_TEST=1 to override.');
  process.exit(1);
}

if (config.isProduction && process.env.SEED_ALLOW_PRODUCTION !== '1') {
  console.error('[seed] refusing to seed a production database; set SEED_ALLOW_PRODUCTION=1 only for a deliberate demo.');
  process.exit(1);
}

// A development database is the default safe target. Any other name (including
// a restored or clean drill database) must be named explicitly, so a stale
// DATABASE_URL cannot silently seed the wrong database.
if (!config.isTest && !/_dev$/.test(databaseName) && process.env.SEED_CONFIRM_DATABASE !== databaseName) {
  console.error(
    `[seed] refusing to seed '${databaseName}'; set SEED_CONFIRM_DATABASE=${databaseName} to confirm this target.`,
  );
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
