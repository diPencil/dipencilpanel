import React from 'react';

/**
 * Safe mini-renderer for Super Feliz (assistant) replies.
 *
 * Builds React elements from the reply text only - no HTML is ever
 * executed and there is no dangerouslySetInnerHTML. Whatever markdown
 * the model emits is converted to the house format the engineer asked
 * for: no asterisks and no hyphen/bullet markers ever show, headings
 * render bold with their description as plain text below, every list
 * (bulleted or numbered in the source) renders as a numbered list
 * 1, 2, 3, and the brand names Pencil / Super Feliz / diPencil render
 * bold and blue. Links are honoured only for http/https and open with
 * rel="noopener noreferrer". Used for assistant messages only; user
 * and human-agent messages stay plain text.
 */

const BRAND_SPLIT = /(Super Feliz|diPencil|Pencil)/g;

function isBrand(part: string): boolean {
  return part === 'Super Feliz' || part === 'Pencil' || part === 'diPencil';
}

/** Plain text: brand names highlighted, stray asterisks removed. */
function renderPlain(text: string, keyPrefix: string): React.ReactNode[] {
  const clean = text.replace(/\*/g, '');
  return clean.split(BRAND_SPLIT).map((part, i) =>
    isBrand(part) ? (
      <strong key={`${keyPrefix}-${i}`} className="font-semibold text-blue-600">
        {part}
      </strong>
    ) : (
      <React.Fragment key={`${keyPrefix}-${i}`}>{part}</React.Fragment>
    ),
  );
}

const INLINE_PATTERN =
  /\*\*([^*]+)\*\*|\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)|(https?:\/\/[^\s<]+)/g;

/** Inline: **bold**, [label](url) and bare URLs; everything else plain. */
function renderInline(text: string, keyPrefix: string): React.ReactNode[] {
  const nodes: React.ReactNode[] = [];
  let last = 0;
  let n = 0;
  let match: RegExpExecArray | null;
  INLINE_PATTERN.lastIndex = 0;
  while ((match = INLINE_PATTERN.exec(text)) !== null) {
    if (match.index > last) {
      nodes.push(...renderPlain(text.slice(last, match.index), `${keyPrefix}-p${n}`));
    }
    if (match[1] !== undefined) {
      nodes.push(
        <strong key={`${keyPrefix}-s${n}`}>
          {renderPlain(match[1], `${keyPrefix}-sb${n}`)}
        </strong>,
      );
    } else if (match[3] !== undefined) {
      nodes.push(
        <a
          key={`${keyPrefix}-a${n}`}
          href={match[3]}
          target="_blank"
          rel="noopener noreferrer"
          className="text-blue-600 underline"
        >
          {renderPlain(match[2], `${keyPrefix}-at${n}`)}
        </a>,
      );
    } else if (match[4] !== undefined) {
      const url = match[4].replace(/[.,;:]$/, '');
      nodes.push(
        <a
          key={`${keyPrefix}-u${n}`}
          href={url}
          target="_blank"
          rel="noopener noreferrer"
          className="text-blue-600 underline"
        >
          {url}
        </a>,
      );
      if (url.length < match[4].length) {
        nodes.push(...renderPlain(match[4].slice(url.length), `${keyPrefix}-up${n}`));
      }
    }
    last = match.index + match[0].length;
    n++;
  }
  if (last < text.length) {
    nodes.push(...renderPlain(text.slice(last), `${keyPrefix}-e${n}`));
  }
  return nodes;
}

export function AssistantMarkdown({ text }: { text: string }) {
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  const blocks: React.ReactNode[] = [];
  let listItems: string[] = [];
  let blockKey = 0;

  const flushList = () => {
    if (listItems.length === 0) return;
    const items = listItems;
    listItems = [];
    const key = blockKey++;
    blocks.push(
      <ol key={key} className="list-decimal space-y-1 ps-5">
        {items.map((item, i) => (
          <li key={i}>{renderInline(item, `li${key}-${i}`)}</li>
        ))}
      </ol>,
    );
  };

  for (const rawLine of lines) {
    const line = rawLine.trim();
    const heading = line.match(/^#{1,6}\s+(.*)$/);
    const bullet = line.match(/^[-*•]\s+(.*)$/);
    const numbered = line.match(/^\d+[.)]\s+(.*)$/);
    if (heading) {
      flushList();
      const key = blockKey++;
      blocks.push(
        <p key={key} className="font-semibold">
          {renderInline(heading[1], `h${key}`)}
        </p>,
      );
    } else if (bullet || numbered) {
      listItems.push((bullet ?? numbered)![1]);
    } else if (line === '' || /^-{3,}$/.test(line)) {
      flushList();
    } else {
      flushList();
      const key = blockKey++;
      blocks.push(<p key={key}>{renderInline(line, `p${key}`)}</p>);
    }
  }
  flushList();

  return <div className="space-y-2">{blocks}</div>;
}
