'use server';

/**
 * Super Feliz platform settings (Settings -> AI Assistant tab).
 *
 * Operator-gated: only a '*' admin of the operator company may read or
 * change any of this - the keys configure the whole platform.
 *
 * Two layers:
 *  - AiSettings (single row): the GLOBAL switches - enabled + daily
 *    limits. (Its legacy provider/model/key columns predate the keys
 *    table and are only read once, by ensureProviderKeys, to copy the
 *    old key across as ciphertext.)
 *  - AiProviderKey rows: one per provider key the operator adds. Key
 *    values are WRITE-ONLY: encrypted before storage, never returned by
 *    any action (the state below carries metadata only - provider,
 *    model, active flag, timestamps, sanitized last error).
 */

import { z } from 'zod';
import { prisma } from '@/lib/db/prisma';
import { requireOperatorAdmin } from '@/lib/auth/auth-guard';
import { encryptPassword } from '@/lib/migration/migration-utils.server';
import { ensureProviderKeys, OPENAI_COMPATIBLE_BASE_URLS } from '@/lib/chat/provider';
import { logProviderError } from '@/lib/chat/log';
import { logActivity } from '@/lib/audit/activity-log.server';

export interface AiKeyMeta {
  id: string;
  provider: string;
  model: string;
  isActive: boolean;
  priority: number;
  /** Display status: ok (available) | cooldown (until cooldownUntil) | invalid. */
  status: string;
  cooldownUntil: string | null;
  createdAt: string;
  activatedAt: string | null;
  firstUsedAt: string | null;
  lastUsedAt: string | null;
  lastErrorAt: string | null;
  lastError: string | null;
  lastErrorType: string | null;
}

export interface AiSettingsState {
  enabled: boolean;
  dailyLimitPerCompany: number;
  dailyLimitPerUser: number;
  keys: AiKeyMeta[];
  /** The key the chat will try first right now (null when none can serve). */
  servingKeyId: string | null;
}

type Result<T> = { success: true; data: T } | { success: false; error: string };
const forbidden = { success: false as const, error: 'Forbidden' };

const globalSchema = z.object({
  enabled: z.boolean(),
  dailyLimitPerCompany: z.number().int().min(1).max(100000),
  dailyLimitPerUser: z.number().int().min(1).max(100000),
});

const addKeySchema = z.object({
  provider: z.enum(['gemini', 'openrouter', 'groq', 'meta']),
  model: z.string().trim().min(1).max(120),
  apiKey: z.string().trim().min(8).max(500),
  activate: z.boolean(),
});

async function buildState(): Promise<AiSettingsState> {
  await ensureProviderKeys();
  const settings = await prisma.aiSettings.findFirst({
    orderBy: { createdAt: 'asc' },
  });
  const keys = await prisma.aiProviderKey.findMany({
    orderBy: [{ provider: 'asc' }, { priority: 'asc' }, { createdAt: 'asc' }],
  });
  const now = new Date();
  const displayStatus = (k: (typeof keys)[number]): string => {
    if (k.status === 'cooldown' && k.cooldownUntil && k.cooldownUntil <= now) {
      return 'ok';
    }
    return k.status;
  };
  // Mirror of the chat pool: the anchor's provider, first eligible key.
  const anchor = keys.find((k) => k.isActive);
  const serving = anchor
    ? keys.find((k) => k.provider === anchor.provider && displayStatus(k) === 'ok')
    : undefined;
  return {
    enabled: settings?.enabled ?? false,
    dailyLimitPerCompany: settings?.dailyLimitPerCompany ?? 200,
    dailyLimitPerUser: settings?.dailyLimitPerUser ?? 50,
    servingKeyId: serving?.id ?? null,
    keys: keys.map((k) => ({
      id: k.id,
      provider: k.provider,
      model: k.model,
      isActive: k.isActive,
      priority: k.priority,
      status: displayStatus(k),
      cooldownUntil: k.cooldownUntil?.toISOString() ?? null,
      createdAt: k.createdAt.toISOString(),
      activatedAt: k.activatedAt?.toISOString() ?? null,
      firstUsedAt: k.firstUsedAt?.toISOString() ?? null,
      lastUsedAt: k.lastUsedAt?.toISOString() ?? null,
      lastErrorAt: k.lastErrorAt?.toISOString() ?? null,
      lastError: k.lastError,
      lastErrorType: k.lastErrorType,
    })),
  };
}

export async function getAiSettingsState(): Promise<Result<AiSettingsState>> {
  const session = await requireOperatorAdmin();
  if (!session) return forbidden;
  try {
    return { success: true as const, data: await buildState() };
  } catch (error) {
    return { success: false as const, error: String(error) };
  }
}

export async function saveAiSettings(
  input: z.infer<typeof globalSchema>,
): Promise<Result<AiSettingsState>> {
  const session = await requireOperatorAdmin();
  if (!session) return forbidden;
  const parsed = globalSchema.safeParse(input);
  if (!parsed.success) return { success: false as const, error: 'Invalid settings' };
  try {
    const existing = await prisma.aiSettings.findFirst({
      orderBy: { createdAt: 'asc' },
    });
    const row = existing
      ? await prisma.aiSettings.update({ where: { id: existing.id }, data: parsed.data })
      : await prisma.aiSettings.create({ data: parsed.data });
    await logActivity(session, {
      action: 'ai_settings.update',
      entityType: 'ai_settings',
      entityId: row.id,
      entityLabel: 'Super Feliz',
      details: { enabled: parsed.data.enabled },
    });
    return { success: true as const, data: await buildState() };
  } catch (error) {
    return { success: false as const, error: String(error) };
  }
}

export async function addAiKey(
  input: z.infer<typeof addKeySchema>,
): Promise<Result<AiSettingsState>> {
  const session = await requireOperatorAdmin();
  if (!session) return forbidden;
  const parsed = addKeySchema.safeParse(input);
  if (!parsed.success) return { success: false as const, error: 'Invalid key details' };
  try {
    await ensureProviderKeys();
    const activeCount = await prisma.aiProviderKey.count({ where: { isActive: true } });
    const makeActive = parsed.data.activate || activeCount === 0;
    const maxPriority = await prisma.aiProviderKey.aggregate({
      where: { provider: parsed.data.provider },
      _max: { priority: true },
    });
    const priority = (maxPriority._max.priority ?? -1) + 1;
    const created = await prisma.$transaction(async (tx) => {
      if (makeActive) {
        await tx.aiProviderKey.updateMany({
          where: { isActive: true },
          data: { isActive: false },
        });
      }
      return tx.aiProviderKey.create({
        data: {
          provider: parsed.data.provider,
          model: parsed.data.model,
          apiKeyEncrypted: encryptPassword(parsed.data.apiKey),
          isActive: makeActive,
          activatedAt: makeActive ? new Date() : null,
          priority,
        },
      });
    });
    await logActivity(session, {
      action: 'ai_key.add',
      entityType: 'ai_provider_key',
      entityId: created.id,
      entityLabel: `${parsed.data.provider} / ${parsed.data.model}`,
      details: { provider: parsed.data.provider, model: parsed.data.model, activated: makeActive },
    });
    return { success: true as const, data: await buildState() };
  } catch (error) {
    return { success: false as const, error: String(error) };
  }
}

const modelsSchema = z.object({
  provider: z.enum(['gemini', 'openrouter', 'groq', 'meta']),
  apiKey: z.string().trim().min(8).max(500),
});

/**
 * The LIVE list of models a provider key can actually use, fetched from
 * the provider's own API with the key from the add-key form (used
 * server-side only, never stored or logged). Gemini: models supporting
 * generateContent. OpenAI-compatible providers: their /models list.
 */
export async function fetchProviderModels(
  input: z.infer<typeof modelsSchema>,
): Promise<Result<string[]>> {
  const session = await requireOperatorAdmin();
  if (!session) return forbidden;
  const parsed = modelsSchema.safeParse(input);
  if (!parsed.success) return { success: false as const, error: 'Invalid request' };
  const { provider, apiKey } = parsed.data;
  try {
    const ids: string[] = [];
    if (provider === 'gemini') {
      let pageToken = '';
      for (let page = 0; page < 3; page++) {
        const url =
          'https://generativelanguage.googleapis.com/v1beta/models?pageSize=200' +
          (pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : '');
        const res = await fetch(url, { headers: { 'x-goog-api-key': apiKey } });
        if (!res.ok) {
          logProviderError('gemini', res.status);
          return {
            success: false as const,
            error: `Gemini returned ${res.status} - check the API key`,
          };
        }
        const data = (await res.json()) as {
          models?: Array<{ name?: string; supportedGenerationMethods?: string[] }>;
          nextPageToken?: string;
        };
        for (const m of data.models ?? []) {
          if (!m.name) continue;
          if (
            m.supportedGenerationMethods &&
            !m.supportedGenerationMethods.includes('generateContent')
          ) {
            continue;
          }
          ids.push(m.name.replace(/^models\//, ''));
        }
        pageToken = data.nextPageToken ?? '';
        if (!pageToken) break;
      }
    } else {
      const baseUrl = OPENAI_COMPATIBLE_BASE_URLS[provider];
      const res = await fetch(`${baseUrl}/models`, {
        headers: { Authorization: `Bearer ${apiKey}` },
      });
      if (!res.ok) {
        let host = provider;
        try {
          host = new URL(baseUrl).hostname;
        } catch {
          // keep the provider id as the label
        }
        logProviderError(host, res.status);
        return {
          success: false as const,
          error: `Provider returned ${res.status} - check the API key`,
        };
      }
      const data = (await res.json()) as { data?: Array<{ id?: string }> };
      for (const m of data.data ?? []) {
        if (m.id) ids.push(m.id);
      }
    }
    const unique = [...new Set(ids)];
    if (unique.length === 0) {
      return { success: false as const, error: 'The provider returned no usable models' };
    }
    return { success: true as const, data: unique };
  } catch {
    return { success: false as const, error: 'Could not reach the provider' };
  }
}

export async function activateAiKey(id: string): Promise<Result<AiSettingsState>> {
  const session = await requireOperatorAdmin();
  if (!session) return forbidden;
  try {
    const target = await prisma.aiProviderKey.findUnique({ where: { id } });
    if (!target) return { success: false as const, error: 'Key not found' };
    await prisma.$transaction(async (tx) => {
      await tx.aiProviderKey.updateMany({
        where: { isActive: true },
        data: { isActive: false },
      });
      await tx.aiProviderKey.update({
        where: { id },
        data: { isActive: true, activatedAt: new Date(), status: 'ok', cooldownUntil: null },
      });
    });
    await logActivity(session, {
      action: 'ai_key.activate',
      entityType: 'ai_provider_key',
      entityId: id,
      entityLabel: `${target.provider} / ${target.model}`,
    });
    return { success: true as const, data: await buildState() };
  } catch (error) {
    return { success: false as const, error: String(error) };
  }
}

export async function moveAiKey(
  id: string,
  direction: 'up' | 'down',
): Promise<Result<AiSettingsState>> {
  const session = await requireOperatorAdmin();
  if (!session) return forbidden;
  try {
    const target = await prisma.aiProviderKey.findUnique({ where: { id } });
    if (!target) return { success: false as const, error: 'Key not found' };
    const siblings = await prisma.aiProviderKey.findMany({
      where: { provider: target.provider },
      orderBy: [{ priority: 'asc' }, { createdAt: 'asc' }],
    });
    const index = siblings.findIndex((k) => k.id === id);
    const swapIndex = direction === 'up' ? index - 1 : index + 1;
    if (index < 0 || swapIndex < 0 || swapIndex >= siblings.length) {
      return { success: true as const, data: await buildState() };
    }
    const other = siblings[swapIndex];
    await prisma.$transaction(async (tx) => {
      await tx.aiProviderKey.update({
        where: { id: target.id },
        data: { priority: other.priority },
      });
      await tx.aiProviderKey.update({
        where: { id: other.id },
        data: { priority: target.priority },
      });
    });
    await logActivity(session, {
      action: 'ai_key.reorder',
      entityType: 'ai_provider_key',
      entityId: id,
      entityLabel: `${target.provider} / ${target.model}`,
      details: { direction },
    });
    return { success: true as const, data: await buildState() };
  } catch (error) {
    return { success: false as const, error: String(error) };
  }
}

export async function deleteAiKey(id: string): Promise<Result<AiSettingsState>> {
  const session = await requireOperatorAdmin();
  if (!session) return forbidden;
  try {
    const target = await prisma.aiProviderKey.findUnique({ where: { id } });
    if (!target) return { success: false as const, error: 'Key not found' };
    await prisma.aiProviderKey.delete({ where: { id } });
    await logActivity(session, {
      action: 'ai_key.delete',
      entityType: 'ai_provider_key',
      entityId: id,
      entityLabel: `${target.provider} / ${target.model}`,
      details: { wasActive: target.isActive },
    });
    return { success: true as const, data: await buildState() };
  } catch (error) {
    return { success: false as const, error: String(error) };
  }
}
