import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startTestServer, type TestServer } from './helper.js';

let server: TestServer;

beforeAll(async () => {
  // Real HTTP on an ephemeral port, same stack as production.
  server = await startTestServer();
});

afterAll(async () => {
  await server.close();
});

describe('health endpoints', () => {
  it('GET /api/v1/health returns ok and a request id header', async () => {
    const response = await fetch(`${server.baseUrl}/api/v1/health`);
    expect(response.status).toBe(200);
    expect(await response.json() as any).toMatchObject({ status: 'ok' });
    expect(response.headers.get('x-request-id')).toBeTruthy();
  });

  it('GET /api/v1/ready checks the database', async () => {
    const response = await fetch(`${server.baseUrl}/api/v1/ready`);
    expect(response.status).toBe(200);
    expect(await response.json() as any).toMatchObject({ status: 'ready', database: 'up' });
  });

  it('unknown routes return a structured 404 without stack traces', async () => {
    const response = await fetch(`${server.baseUrl}/api/v1/does-not-exist`);
    expect(response.status).toBe(404);
    const body = (await response.json() as any) as { error: { code: string }; requestId: string };
    expect(body.error.code).toBe('ROUTE_NOT_FOUND');
    expect(body.requestId).toBeTruthy();
    expect(JSON.stringify(body)).not.toContain('stack');
  });
});
