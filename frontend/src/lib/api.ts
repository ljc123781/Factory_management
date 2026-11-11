export class ApiError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
    public readonly requestId?: string,
    public readonly details?: unknown,
  ) {
    super(message);
    this.name = 'ApiError';
  }

  get isUnauthenticated(): boolean {
    return this.status === 401;
  }

  get isForbidden(): boolean {
    return this.status === 403;
  }

  get isNetwork(): boolean {
    return this.status === 0;
  }
}

type Json = Record<string, unknown> | unknown[];

interface RequestOptions extends RequestInit {
  timeoutMs?: number;
}

async function request<T>(path: string, init: RequestOptions = {}): Promise<T> {
  const { timeoutMs, ...fetchInit } = init;
  const headers = new Headers(fetchInit.headers);
  if (fetchInit.body && !(fetchInit.body instanceof FormData) && !headers.has('content-type')) {
    headers.set('content-type', 'application/json');
  }

  const controller = timeoutMs ? new AbortController() : undefined;
  const timer = controller
    ? setTimeout(() => controller.abort(), timeoutMs)
    : undefined;

  let response: Response;
  try {
    response = await fetch(`/api/v1${path}`, {
      ...fetchInit,
      headers,
      credentials: 'include',
      signal: controller?.signal ?? fetchInit.signal,
    });
  } catch {
    if (controller?.signal.aborted) {
      throw new ApiError(
        0,
        'NETWORK_TIMEOUT',
        '请求超时，结果未知。请求可能已被服务端处理，请使用同一幂等键重试或查询结果。',
      );
    }
    throw new ApiError(0, 'NETWORK_ERROR', '无法连接服务器，请检查网络或后端是否已启动');
  } finally {
    if (timer) clearTimeout(timer);
  }

  const requestId = response.headers.get('x-request-id') ?? undefined;
  const isJson = response.headers.get('content-type')?.includes('application/json');
  const payload = isJson ? ((await response.json()) as Json) : undefined;

  if (!response.ok) {
    const error = (payload as { error?: { code?: string; message?: string; details?: unknown } } | undefined)?.error;
    throw new ApiError(
      response.status,
      error?.code ?? 'UNKNOWN_ERROR',
      error?.message ?? '请求失败',
      requestId,
      error?.details,
    );
  }

  return payload as T;
}

export const api = {
  get: <T>(path: string) => request<T>(path),
  post: <T>(path: string, body?: unknown, headers?: Record<string, string>, timeoutMs?: number) =>
    request<T>(path, {
      method: 'POST',
      body: body === undefined ? undefined : JSON.stringify(body),
      headers,
      timeoutMs,
    }),
  postForm: <T>(path: string, form: FormData, timeoutMs?: number) =>
    request<T>(path, { method: 'POST', body: form, timeoutMs }),
  patch: <T>(path: string, body?: unknown, headers?: Record<string, string>) =>
    request<T>(path, { method: 'PATCH', body: body === undefined ? undefined : JSON.stringify(body), headers }),
  del: <T>(path: string) => request<T>(path, { method: 'DELETE' }),
};
