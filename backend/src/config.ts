import { z } from 'zod';

// Node >= 20.12 can load .env natively. A missing .env is fine (e.g. production uses real env vars).
// The repo keeps a single .env at its root; commands may run from the repo root or from backend/.
for (const candidate of ['.env', '../.env']) {
  try {
    process.loadEnvFile(candidate);
    break;
  } catch {
    // try the next location
  }
}

const EnvSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  HOST: z.string().default('127.0.0.1'),
  DATABASE_URL: z.string().min(1, 'DATABASE_URL is required'),
  DATABASE_URL_TEST: z.string().min(1).optional(),
  SESSION_SECRET: z.string().min(32, 'SESSION_SECRET must be at least 32 characters'),
  SESSION_TTL_HOURS: z.coerce.number().int().positive().default(12),
  UPLOAD_DIR: z.string().default('./uploads'),
  MAX_UPLOAD_BYTES: z.coerce.number().int().positive().default(5 * 1024 * 1024),
  IDEMPOTENCY_TTL_HOURS: z.coerce.number().int().positive().default(168),
  CORS_ORIGINS: z.string().default('http://localhost:5173,http://127.0.0.1:5173'),
});

const parsed = EnvSchema.safeParse(process.env);

if (!parsed.success) {
  const problems = parsed.error.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`);
  // Print only the variable names and reasons; never print values.
  console.error('[config] invalid environment:\n' + problems.map((p) => `  - ${p}`).join('\n'));
  process.exit(1);
}

const env = parsed.data;

export const config = {
  nodeEnv: env.NODE_ENV,
  isProduction: env.NODE_ENV === 'production',
  isTest: env.NODE_ENV === 'test',
  port: env.PORT,
  host: env.HOST,
  databaseUrl: env.NODE_ENV === 'test' && env.DATABASE_URL_TEST ? env.DATABASE_URL_TEST : env.DATABASE_URL,
  sessionSecret: env.SESSION_SECRET,
  sessionTtlHours: env.SESSION_TTL_HOURS,
  uploadDir: env.UPLOAD_DIR,
  maxUploadBytes: env.MAX_UPLOAD_BYTES,
  idempotencyTtlHours: env.IDEMPOTENCY_TTL_HOURS,
  corsOrigins: env.CORS_ORIGINS.split(',')
    .map((origin) => origin.trim())
    .filter(Boolean),
} as const;

if (config.isTest && !env.DATABASE_URL_TEST) {
  console.error('[config] NODE_ENV=test requires DATABASE_URL_TEST (tests must never touch the dev database).');
  process.exit(1);
}

if (config.isTest && !/_test(\?|$)/.test(config.databaseUrl)) {
  console.error('[config] refusing to run tests: database name must end with "_test".');
  process.exit(1);
}
