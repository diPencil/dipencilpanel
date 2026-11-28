/**
 * Tokenised public invoice view links (batch 4, B22).
 *
 * Format is "<invoiceId>.<hmac-hex>": HMAC-SHA256 over the invoice id with
 * AUTH_SECRET, the same secret source lib/auth/auth.ts uses (no fallback
 * literal, fails closed when unset). The token binds to exactly one invoice
 * and has no expiry: the HMAC is unguessable without the secret, so a link
 * stays valid until the secret is rotated. Verification uses
 * timingSafeEqual so a forged token cannot be probed byte by byte.
 */

import { createHmac, timingSafeEqual } from 'node:crypto';

function getSecret(): string {
  const secret = process.env.AUTH_SECRET;
  if (!secret) {
    throw new Error(
      'AUTH_SECRET environment variable is not set. Set AUTH_SECRET in the environment to enable invoice view links.',
    );
  }
  return secret;
}

function signInvoiceId(invoiceId: string): string {
  return createHmac('sha256', getSecret()).update(invoiceId).digest('hex');
}

export function createInvoiceViewToken(invoiceId: string): string {
  return `${invoiceId}.${signInvoiceId(invoiceId)}`;
}

export function verifyInvoiceViewToken(token: string): string | null {
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [invoiceId, provided] = parts;
  if (!invoiceId || !/^[0-9a-f]{64}$/.test(provided)) return null;
  const expected = signInvoiceId(invoiceId);
  const providedBuffer = Buffer.from(provided, 'utf8');
  const expectedBuffer = Buffer.from(expected, 'utf8');
  if (providedBuffer.length !== expectedBuffer.length) return null;
  return timingSafeEqual(providedBuffer, expectedBuffer) ? invoiceId : null;
}
