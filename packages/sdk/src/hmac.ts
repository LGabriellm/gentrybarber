import { createHmac, timingSafeEqual } from 'node:crypto';

export const GENTRYHUB_SIGNATURE_HEADER = 'x-gentryhub-signature';

/** Signs a raw UTF-8 webhook/payload body using HMAC-SHA256 hex. */
export function signPayload(rawBody: string, secret: string): string {
  return createHmac('sha256', secret).update(rawBody, 'utf8').digest('hex');
}

/** Constant-time UTF-8 string comparison for secrets and HMAC digests. */
export function safeEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return timingSafeEqual(bufA, bufB);
}

/** Verifies an incoming GentryHub HMAC-SHA256 signature (accepts optional `sha256=` prefix). */
export function verifySignature(rawBody: string, signature: string | null | undefined, secret: string): boolean {
  if (!signature || !secret) return false;
  const provided = signature.startsWith('sha256=') ? signature.slice(7) : signature;
  return safeEqual(provided.toLowerCase(), signPayload(rawBody, secret));
}
