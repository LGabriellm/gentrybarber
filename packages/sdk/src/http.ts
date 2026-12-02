import type { z } from 'zod';

export class GentryHubSdkError extends Error {
  constructor(
    message: string,
    public readonly status: number | null,
    public readonly code: string,
    public readonly body: unknown = null,
  ) {
    super(message);
    this.name = 'GentryHubSdkError';
  }
}

export interface RequestJsonOptions<T> {
  url: string;
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  headers?: Record<string, string>;
  body?: unknown;
  schema: z.ZodType<T>;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}

/** Validated JSON request with strict timeout and Zod output parsing. */
export async function requestJson<T>(options: RequestJsonOptions<T>): Promise<T> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), options.timeoutMs ?? 10_000);
  const fetchFn = options.fetchImpl ?? fetch;

  try {
    const hasBody = options.body !== undefined;
    const response = await fetchFn(options.url, {
      method: options.method ?? 'GET',
      headers: {
        Accept: 'application/json',
        ...(hasBody ? { 'Content-Type': 'application/json' } : {}),
        ...options.headers,
      },
      body: hasBody ? JSON.stringify(options.body) : undefined,
      signal: controller.signal,
      cache: 'no-store',
      redirect: 'error',
    });

    const rawText = await response.text();
    let parsed: unknown = null;
    if (rawText.length > 0) {
      try {
        parsed = JSON.parse(rawText);
      } catch {
        parsed = rawText;
      }
    }

    if (!response.ok) {
      const errorCode =
        parsed && typeof parsed === 'object' && 'error' in parsed && typeof (parsed as { error?: unknown }).error === 'string'
          ? (parsed as { error: string }).error
          : `HTTP_${response.status}`;
      const errorMessage =
        parsed && typeof parsed === 'object' && 'message' in parsed && typeof (parsed as { message?: unknown }).message === 'string'
          ? (parsed as { message: string }).message
          : `GentryHub API returned HTTP ${response.status}`;
      throw new GentryHubSdkError(errorMessage, response.status, errorCode, parsed);
    }

    const validated = options.schema.safeParse(parsed);
    if (!validated.success) {
      throw new GentryHubSdkError(
        `Invalid GentryHub API response contract: ${validated.error.message}`,
        response.status,
        'INVALID_RESPONSE',
        parsed,
      );
    }
    return validated.data;
  } catch (error) {
    if (error instanceof GentryHubSdkError) throw error;
    const isAbort = error instanceof Error && error.name === 'AbortError';
    throw new GentryHubSdkError(
      isAbort ? `Request timed out after ${options.timeoutMs ?? 10_000}ms` : (error instanceof Error ? error.message : String(error)),
      null,
      isAbort ? 'TIMEOUT' : 'NETWORK_ERROR',
      null,
    );
  } finally {
    clearTimeout(timeout);
  }
}
