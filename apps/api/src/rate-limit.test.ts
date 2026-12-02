import { createHmac } from 'node:crypto';
import type { FastifyRequest } from 'fastify';
import { describe, expect, it } from 'vitest';
import { resolveVerifiedClientIp } from './rate-limit';

const secret = 's'.repeat(32);

function makeRequest(headers: Record<string, string>, ip = '10.0.0.1'): FastifyRequest {
  return { headers, ip } as unknown as FastifyRequest;
}

describe('resolveVerifiedClientIp', () => {
  it('accepts a valid timestamped HMAC-signed IP within the 60s skew window', () => {
    const nowMs = 1_750_000_000_000;
    const ts = String(Math.floor(nowMs / 1000));
    const ip = '203.0.113.45';
    const sig = createHmac('sha256', secret).update(`${ts}:${ip}`).digest('hex');
    const req = makeRequest({
      'x-platform-forwarded-ip': ip,
      'x-platform-forwarded-ip-ts': ts,
      'x-platform-forwarded-ip-sig': sig,
    });
    expect(resolveVerifiedClientIp(req, secret, nowMs)).toBe(ip);
  });

  it('rejects expired timestamps (>60s skew), invalid IP syntax, and tampered signatures', () => {
    const nowMs = 1_750_000_000_000;
    const expiredTs = String(Math.floor(nowMs / 1000) - 120);
    const ip = '203.0.113.45';
    const expiredSig = createHmac('sha256', secret).update(`${expiredTs}:${ip}`).digest('hex');
    expect(resolveVerifiedClientIp(makeRequest({
      'x-platform-forwarded-ip': ip,
      'x-platform-forwarded-ip-ts': expiredTs,
      'x-platform-forwarded-ip-sig': expiredSig,
    }), secret, nowMs)).toBe('10.0.0.1');

    const freshTs = String(Math.floor(nowMs / 1000));
    const bogusIp = '::::';
    const bogusSig = createHmac('sha256', secret).update(`${freshTs}:${bogusIp}`).digest('hex');
    expect(resolveVerifiedClientIp(makeRequest({
      'x-platform-forwarded-ip': bogusIp,
      'x-platform-forwarded-ip-ts': freshTs,
      'x-platform-forwarded-ip-sig': bogusSig,
    }), secret, nowMs)).toBe('10.0.0.1');

    expect(resolveVerifiedClientIp(makeRequest({
      'x-platform-forwarded-ip': ip,
      'x-platform-forwarded-ip-ts': freshTs,
      'x-platform-forwarded-ip-sig': '0'.repeat(64),
    }), secret, nowMs)).toBe('10.0.0.1');
  });
});
