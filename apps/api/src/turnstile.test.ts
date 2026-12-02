import { describe, expect, it, vi } from 'vitest';
import { verifyTurnstileToken } from './turnstile';

describe('verifyTurnstileToken adapter', () => {
  it('succeeds when Cloudflare Turnstile confirms success=true', async () => {
    const mockFetch = vi.fn<typeof fetch>().mockResolvedValue(Response.json({ success: true }));
    const result = await verifyTurnstileToken('secret_key', 'valid_token_1234567890', '203.0.113.10', mockFetch);
    expect(result).toEqual({ ok: true, errorCodes: undefined });
    expect(mockFetch).toHaveBeenCalledTimes(1);
    const body = String(mockFetch.mock.calls[0]![1]!.body);
    expect(body).toContain('secret=secret_key');
    expect(body).toContain('response=valid_token_1234567890');
    expect(body).toContain('remoteip=203.0.113.10');
  });

  it('fails closed on short/empty tokens, failed verification, or network errors', async () => {
    expect((await verifyTurnstileToken('secret_key', 'short')).ok).toBe(false);

    const failFetch = vi.fn<typeof fetch>().mockResolvedValue(Response.json({ success: false, 'error-codes': ['invalid-input-response'] }));
    const failed = await verifyTurnstileToken('secret_key', 'invalid_token_123456', undefined, failFetch);
    expect(failed.ok).toBe(false);
    expect(failed.errorCodes).toEqual(['invalid-input-response']);

    const errFetch = vi.fn<typeof fetch>().mockRejectedValue(new Error('timeout'));
    const errored = await verifyTurnstileToken('secret_key', 'valid_token_123456', undefined, errFetch);
    expect(errored.ok).toBe(false);
    expect(errored.errorCodes).toEqual(['network-error']);
  });
});
