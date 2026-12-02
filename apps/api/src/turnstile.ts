export interface TurnstileVerificationResult {
  ok: boolean;
  errorCodes?: string[];
}

/**
 * Explicit adapter for Cloudflare Turnstile server-side verification.
 * Fails closed on invalid/empty tokens or upstream errors when enabled.
 */
export async function verifyTurnstileToken(
  secret: string,
  token: string,
  remoteIp?: string,
  fetcher: typeof fetch = fetch,
): Promise<TurnstileVerificationResult> {
  if (!secret || !token || token.length < 10 || token.length > 2048) {
    return { ok: false, errorCodes: ['invalid-input-response'] };
  }
  const body = new URLSearchParams({
    secret,
    response: token,
    ...(remoteIp ? { remoteip: remoteIp } : {}),
  });
  try {
    const response = await fetcher('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: body.toString(),
      signal: AbortSignal.timeout(5_000),
    });
    if (!response.ok) return { ok: false, errorCodes: [`http-${response.status}`] };
    const data = await response.json() as { success?: boolean; 'error-codes'?: unknown };
    return {
      ok: data.success === true,
      errorCodes: Array.isArray(data['error-codes']) ? data['error-codes'].map(String) : undefined,
    };
  } catch {
    return { ok: false, errorCodes: ['network-error'] };
  }
}
