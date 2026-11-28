/**
 * Super Feliz provider adapter for every OpenAI-compatible API
 * (OpenRouter, Groq, Meta Model API). One implementation, three
 * providers - they differ only by base URL (see lib/chat/provider.ts).
 * Server-only.
 */

import type { ChatCompleteInput } from '../provider';
import { logProviderError } from '../log';

export async function openAiCompatibleChatComplete(
  baseUrl: string,
  { apiKey, model, system, messages }: ChatCompleteInput,
): Promise<string> {
  const res = await fetch(`${baseUrl}/chat/completions`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify({
      model,
      messages: [
        { role: 'system', content: system },
        ...messages.map((m) => ({ role: m.role, content: m.content })),
      ],
      max_tokens: 1024,
      temperature: 0.3,
    }),
  });
  if (!res.ok) {
    let host = 'openai-compatible';
    try {
      host = new URL(baseUrl).hostname;
    } catch {
      // keep the generic label
    }
    logProviderError(host, res.status);
    throw new Error(`Provider request failed (${res.status})`);
  }
  const data = (await res.json()) as {
    choices?: Array<{ message?: { content?: string } }>;
  };
  const text = data.choices?.[0]?.message?.content?.trim();
  if (!text) throw new Error('Provider returned an empty response');
  return text;
}
