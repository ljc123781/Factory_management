import { PrismaClient } from '@prisma/client';
import { config } from '../config.js';

function databaseUrl(original: string): string {
  if (!config.isTest) return original;
  // A full integration run starts a Prisma engine per test file. Keeping each
  // pool small avoids exhausting the portable PostgreSQL connection slots.
  const url = new URL(original);
  if (!url.searchParams.has('connection_limit')) url.searchParams.set('connection_limit', '1');
  return url.toString();
}

export const prisma = new PrismaClient({
  datasources: { db: { url: databaseUrl(config.databaseUrl) } },
  // Expected constraint violations are asserted in tests; keep their output quiet.
  log: config.isTest ? [] : config.isProduction ? ['error'] : ['warn', 'error'],
});
