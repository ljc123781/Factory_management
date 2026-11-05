import { PrismaClient } from '@prisma/client';
import { config } from '../config.js';

export const prisma = new PrismaClient({
  datasources: { db: { url: config.databaseUrl } },
  // Expected constraint violations are asserted in tests; keep their output quiet.
  log: config.isTest ? [] : config.isProduction ? ['error'] : ['warn', 'error'],
});
