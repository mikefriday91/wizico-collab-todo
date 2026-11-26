import type { ErrorCode, OpError } from '@wizico/shared';
import { API_URL } from './config';

export class ApiError extends Error {
  constructor(
    readonly code: ErrorCode,
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

/** Typed fetch wrapper: JSON in/out, uniform `ApiError` with the server's error code. */
export async function api<T>(
  path: string,
  init: { method?: string; body?: unknown; token?: string | null } = {},
): Promise<T> {
  let res: Response;
  try {
    res = await fetch(API_URL + path, {
      method: init.method ?? 'GET',
      headers: {
        'content-type': 'application/json',
        ...(init.token ? { authorization: `Bearer ${init.token}` } : {}),
      },
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
    });
  } catch {
    throw new ApiError('INTERNAL', 'Network error: the server is unreachable', 0);
  }
  if (res.status === 204) return undefined as T;
  const data: unknown = await res.json().catch(() => undefined);
  if (!res.ok) {
    const error = (data as { error?: OpError } | undefined)?.error;
    throw new ApiError(
      error?.code ?? 'INTERNAL',
      error?.message ?? `HTTP ${res.status}`,
      res.status,
    );
  }
  return data as T;
}
