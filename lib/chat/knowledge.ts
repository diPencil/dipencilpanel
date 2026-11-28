/**
 * Super Feliz - studio knowledge base (server-only).
 *
 * The knowledge file is GENERATED from the Pencil studio website sources
 * (public marketing content only - see scripts/build-kb.mjs) and lives
 * inside the panel as a static file: the panel has NO runtime dependency
 * on the studio folder. Rebuild it with `pnpm kb:build` on a machine
 * where the studio project sits next to the panel.
 *
 * Retrieval is deliberately simple: the compact company core is always
 * included, and every section whose keywords match the user's message is
 * injected IN FULL (the operator asked for complete relevant sections,
 * not summaries), in the user's language only.
 */

import { readFileSync } from 'fs';
import path from 'path';

export interface KbSection {
  id: string;
  keywords: string[];
  en: string;
  ar: string;
}

interface KbFile {
  core: { en: string; ar: string };
  sections: KbSection[];
}

let cached: KbFile | null | undefined;

function loadKb(): KbFile | null {
  if (cached !== undefined) return cached;
  try {
    const raw = readFileSync(
      path.join(process.cwd(), 'lib/chat/knowledge.json'),
      'utf-8',
    );
    cached = JSON.parse(raw) as KbFile;
  } catch {
    cached = null;
  }
  return cached;
}

const MAX_KNOWLEDGE_CHARS = 30000;

export function buildKnowledgeContext(
  message: string,
  language: 'ar' | 'en',
): string {
  const kb = loadKb();
  if (!kb) return '';
  const lower = message.toLowerCase();
  const parts: string[] = [kb.core[language]];
  const matched = kb.sections
    .map((section) => ({
      section,
      score: section.keywords.reduce(
        (n, k) => n + (lower.includes(k.toLowerCase()) ? 1 : 0),
        0,
      ),
    }))
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score);
  // Company questions that matched nothing specific still deserve the
  // company depth: fall back to the About + Feliz sections.
  if (matched.length === 0) {
    for (const id of ['about', 'feliz']) {
      const section = kb.sections.find((s) => s.id === id);
      if (section) parts.push(section[language]);
    }
  } else {
    for (const { section } of matched) parts.push(section[language]);
  }
  return parts.join('\n\n').slice(0, MAX_KNOWLEDGE_CHARS);
}
