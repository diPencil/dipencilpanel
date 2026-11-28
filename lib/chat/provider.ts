/**
 * Super Feliz - provider layer (server-only).
 *
 * One interface for every AI provider. Gemini ships first (native API);
 * OpenRouter, Groq and Meta Model API are all OpenAI-compatible, so they
 * share a single adapter and differ only by base URL - switching the
 * platform provider later is a settings change, not a rebuild.
 *
 * Keys live in AiProviderKey rows. One key is the active anchor: its
 * provider is the serving provider, and ALL of that provider's keys form
 * a rotation pool ordered by priority. On a quota/rate error (429) or an
 * invalid-key error the chat automatically moves to the next key OF THE
 * SAME PROVIDER (never another provider); a quota-hit key parks in a
 * short cooldown, an invalid key is parked until the operator
 * reactivates it. Keys are decrypted in server memory only (same AES
 * helper as the website-migration passwords), never reach the browser
 * and are never logged. Usage health is stamped back onto each key row
 * (first/last use, sanitized last error) for the settings table.
 *
 * AiSettings keeps only the global switches (enabled, daily limits).
 * Its legacy provider/model/apiKeyEncrypted fields are the pre-keys-table
 * storage: on first use, a legacy key is copied into AiProviderKey AS
 * CIPHERTEXT (never decrypted in transit) by ensureProviderKeys().
 */

import { prisma } from '@/lib/db/prisma';
import { logChatState } from './log';
import { decryptPassword } from '@/lib/migration/migration-utils.server';
import { geminiChatComplete } from './providers/gemini';
import { openAiCompatibleChatComplete } from './providers/openai-compatible';

export interface ChatTurn {
  role: 'user' | 'assistant';
  content: string;
}

export interface ChatCompleteInput {
  apiKey: string;
  model: string;
  system: string;
  messages: ChatTurn[];
}

export type ChatCompleteFn = (input: ChatCompleteInput) => Promise<string>;

export const OPENAI_COMPATIBLE_BASE_URLS: Record<string, string> = {
  openrouter: 'https://openrouter.ai/api/v1',
  groq: 'https://api.groq.com/openai/v1',
  meta: 'https://api.meta.ai/v1',
};

export const CHAT_PROVIDERS: Record<string, ChatCompleteFn> = {
  gemini: geminiChatComplete,
  openrouter: (input) =>
    openAiCompatibleChatComplete(OPENAI_COMPATIBLE_BASE_URLS.openrouter, input),
  groq: (input) =>
    openAiCompatibleChatComplete(OPENAI_COMPATIBLE_BASE_URLS.groq, input),
  meta: (input) =>
    openAiCompatibleChatComplete(OPENAI_COMPATIBLE_BASE_URLS.meta, input),
};

export interface AiConfig {
  keyId: string;
  provider: string;
  apiKey: string;
  model: string;
  dailyLimitPerCompany: number;
  dailyLimitPerUser: number;
}

async function legacySettings() {
  return prisma.aiSettings.findFirst({ orderBy: { createdAt: 'asc' } });
}

/**
 * One-time, idempotent move of the pre-keys-table key into AiProviderKey.
 * The stored ciphertext is copied byte-for-byte - it is NOT decrypted
 * here - and the new row becomes the active key.
 */
export async function ensureProviderKeys(): Promise<void> {
  const existing = await prisma.aiProviderKey.count();
  if (existing > 0) return;
  const settings = await legacySettings();
  if (!settings?.apiKeyEncrypted) return;
  await prisma.aiProviderKey.create({
    data: {
      provider: settings.provider,
      model: settings.model,
      apiKeyEncrypted: settings.apiKeyEncrypted,
      isActive: true,
      activatedAt: new Date(),
    },
  });
}

/**
 * The usable assistant configuration, or null when the assistant is off,
 * has no active key, or the active key no longer decrypts (e.g.
 * AUTH_SECRET was rotated - re-adding the key in Settings fixes it).
 */
export interface AiPool {
  provider: string;
  candidates: AiConfig[];
  dailyLimitPerCompany: number;
  dailyLimitPerUser: number;
}

/**
 * The serving pool, or null when the assistant cannot answer: disabled,
 * no active anchor key, or every key of the serving provider is invalid
 * or cooling down. The anchor is the isActive key; the pool is every key
 * of the anchor's provider, ordered by priority, minus parked keys.
 * Decryption happens here, in server memory; a key that no longer
 * decrypts is marked invalid (once) and left out of the pool.
 */
export async function getAiPool(): Promise<AiPool | null> {
  let settings;
  try {
    settings = await legacySettings();
  } catch {
    logChatState('DB_ERROR');
    return null;
  }
  if (!settings) {
    logChatState('NO_KEY');
    return null;
  }
  if (!settings.enabled) {
    logChatState('DISABLED');
    return null;
  }
  let rows;
  try {
    await ensureProviderKeys();
    const anchor = await prisma.aiProviderKey.findFirst({
      where: { isActive: true },
      orderBy: { activatedAt: 'desc' },
    });
    if (!anchor) {
      logChatState('NO_KEY');
      return null;
    }
    rows = await prisma.aiProviderKey.findMany({
      where: { provider: anchor.provider },
      orderBy: [{ priority: 'asc' }, { createdAt: 'asc' }],
    });
  } catch {
    logChatState('DB_ERROR');
    return null;
  }
  const now = new Date();
  const candidates: AiConfig[] = [];
  for (const row of rows) {
    if (row.status === 'invalid') continue;
    if (row.cooldownUntil && row.cooldownUntil > now) continue;
    let apiKey = '';
    try {
      apiKey = decryptPassword(row.apiKeyEncrypted);
    } catch {
      apiKey = '';
    }
    if (!apiKey) {
      logChatState('DECRYPT_FAILED');
      if (row.status !== 'invalid') {
        await recordKeyFailure(row.id, new Error('decrypt failed'));
      }
      continue;
    }
    candidates.push({
      keyId: row.id,
      provider: row.provider,
      apiKey,
      model: row.model,
      dailyLimitPerCompany: settings.dailyLimitPerCompany,
      dailyLimitPerUser: settings.dailyLimitPerUser,
    });
  }
  if (candidates.length === 0) {
    logChatState('ALL_KEYS_UNAVAILABLE');
    return null;
  }
  return {
    provider: rows[0].provider,
    candidates,
    dailyLimitPerCompany: settings.dailyLimitPerCompany,
    dailyLimitPerUser: settings.dailyLimitPerUser,
  };
}

/** Stamp a successful use on the key row (first use is kept once set). */
export async function recordKeySuccess(keyId: string): Promise<void> {
  try {
    const now = new Date();
    const row = await prisma.aiProviderKey.findUnique({
      where: { id: keyId },
      select: { firstUsedAt: true },
    });
    if (!row) return;
    await prisma.aiProviderKey.update({
      where: { id: keyId },
      data: {
        lastUsedAt: now,
        status: 'ok',
        cooldownUntil: null,
        ...(row.firstUsedAt ? {} : { firstUsedAt: now }),
      },
    });
  } catch {
    // Health stamps must never break the chat itself.
  }
}

/** Minutes a quota-hit key rests before the rotation tries it again. */
export const KEY_COOLDOWN_MINUTES = 15;

export type KeyFailureCategory = 'quota' | 'invalid_key' | 'other';

interface ClassifiedError {
  type: string;
  label: string;
  category: KeyFailureCategory;
}

function classifyError(error: unknown): ClassifiedError {
  const message = error instanceof Error ? error.message : String(error);
  const statusMatch = message.match(/\((\d{3})\)/);
  const status = statusMatch ? Number(statusMatch[1]) : null;
  if (status === 429) {
    return { type: 'quota', label: '429 quota exceeded', category: 'quota' };
  }
  if (status === 401 || status === 403) {
    return {
      type: 'invalid_key',
      label: `${status} invalid key`,
      category: 'invalid_key',
    };
  }
  if (message.includes('decrypt')) {
    return { type: 'decrypt_failed', label: 'decrypt failed', category: 'invalid_key' };
  }
  if (status === 404) {
    return { type: 'model_not_found', label: '404 model not found', category: 'other' };
  }
  if (status !== null && status >= 500) {
    return { type: 'provider_error', label: `${status} provider error`, category: 'other' };
  }
  if (message.includes('empty response')) {
    return { type: 'empty_response', label: 'empty response', category: 'other' };
  }
  return {
    type: 'request_failed',
    label: status !== null ? `${status} request failed` : 'request failed',
    category: 'other',
  };
}

/**
 * Record a sanitized failure on the key row (status + class only - never
 * the key, never the provider's raw response body) and park the key when
 * the failure is the key's own fault: quota errors put it in cooldown
 * for KEY_COOLDOWN_MINUTES, invalid-key and decrypt failures mark it
 * invalid until the operator reactivates it. Returns the category so
 * the rotation knows whether moving to the next key can help.
 */
export async function recordKeyFailure(
  keyId: string,
  error: unknown,
): Promise<KeyFailureCategory> {
  const classified = classifyError(error);
  try {
    await prisma.aiProviderKey.update({
      where: { id: keyId },
      data: {
        lastErrorAt: new Date(),
        lastError: classified.label,
        lastErrorType: classified.type,
        ...(classified.category === 'quota'
          ? {
              status: 'cooldown',
              cooldownUntil: new Date(Date.now() + KEY_COOLDOWN_MINUTES * 60_000),
            }
          : {}),
        ...(classified.category === 'invalid_key'
          ? { status: 'invalid', cooldownUntil: null }
          : {}),
      },
    });
  } catch {
    // Health stamps must never break the chat itself.
  }
  return classified.category;
}

export async function chatComplete(
  config: AiConfig,
  system: string,
  messages: ChatTurn[],
): Promise<string> {
  const fn = CHAT_PROVIDERS[config.provider] ?? CHAT_PROVIDERS.gemini;
  return fn({ apiKey: config.apiKey, model: config.model, system, messages });
}

/**
 * Try the pool's keys in priority order. Only quota and invalid-key
 * failures move to the next key (the failing key is parked by
 * recordKeyFailure); any other failure (a retired model, a provider
 * outage) would fail on every key, so it stops at once. When every key
 * is exhausted the last error is thrown and the route answers with the
 * generic provider_error, as before.
 */
export async function chatWithRotation(
  pool: AiPool,
  system: string,
  messages: ChatTurn[],
): Promise<string> {
  let lastError: unknown = new Error('No key available');
  for (const candidate of pool.candidates) {
    try {
      const reply = await chatComplete(candidate, system, messages);
      await recordKeySuccess(candidate.keyId);
      return reply;
    } catch (error) {
      lastError = error;
      const category = await recordKeyFailure(candidate.keyId, error);
      if (category === 'other') throw error;
    }
  }
  throw lastError;
}
