/**
 * Super Feliz - terminal diagnostics (server-only).
 *
 * The chat UI deliberately shows users a generic error, so when a reply
 * fails the only place to learn WHY is the `pnpm dev` terminal. These
 * helpers log a status code + a short class, and internal config states
 * (NO_KEY / DECRYPT_FAILED / DISABLED / DB_ERROR). They NEVER log the
 * API key, a provider response body, or any tenant data.
 */

export function providerErrorClass(status: number): string {
  if (status === 404) return 'MODEL_NOT_FOUND';
  if (status === 429) return 'QUOTA_EXCEEDED';
  if (status === 401 || status === 403) return 'INVALID_KEY';
  if (status === 400) return 'BAD_REQUEST';
  if (status >= 500) return 'PROVIDER_UNAVAILABLE';
  return 'PROVIDER_ERROR';
}

export function logProviderError(provider: string, status: number): void {
  console.error(
    `[feliz] PROVIDER_ERROR provider=${provider} status=${status} class=${providerErrorClass(status)}`,
  );
}

export type ChatConfigState =
  | 'NO_KEY'
  | 'DECRYPT_FAILED'
  | 'DISABLED'
  | 'DB_ERROR'
  | 'ALL_KEYS_UNAVAILABLE';

export function logChatState(state: ChatConfigState): void {
  console.error(`[feliz] ${state}`);
}
