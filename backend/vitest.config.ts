import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    include: ['tests/**/*.test.ts'],
    // Integration tests share one database; run files sequentially.
    fileParallelism: false,
    maxWorkers: 1,
    // Reuse one worker process: spawning a fresh Prisma engine for every file
    // intermittently exhausted local loopback/connection resources on Windows.
    isolate: false,
    testTimeout: 30_000,
    hookTimeout: 30_000,
    env: {
      NODE_ENV: 'test',
      UPLOAD_DIR: './.tmp/uploads-test',
    },
  },
});
