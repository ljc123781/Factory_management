/**
 * Minimal transport helpers for integration tests.
 *
 * `Response.json()` is untyped, so tests otherwise either repeat `as any` at
 * every call site or lose all compile-time checks. Keep the cast here and give
 * each assertion a small response DTO instead.
 */

export interface ApiErrorBody {
  error: {
    code: string;
    message: string;
    details?: unknown;
  };
  requestId?: string;
}

export interface DataBody<T> {
  data: T;
  requestId?: string;
}

export interface PageBody<T> extends DataBody<T[]> {
  meta: {
    page: number;
    pageSize: number;
    total: number;
    [key: string]: unknown;
  };
}

export async function readJson<T>(response: Response): Promise<T> {
  return (await response.json()) as T;
}
