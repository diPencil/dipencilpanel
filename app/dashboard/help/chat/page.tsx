'use client';

import React, { useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Headset, Loader2, Plus, Send } from 'lucide-react';
import { cn } from '@/lib/core/utils';
import { AssistantMarkdown } from '@/components/chat/assistant-markdown';

interface ChatMsg {
  role: 'user' | 'assistant' | 'agent' | 'system';
  content: string;
  authorName?: string | null;
}

function toChatMsgs(
  list: Array<{ role: string; content: string; authorName?: string | null }> | undefined,
): ChatMsg[] {
  return (list ?? []).map((m) => ({
    role:
      m.role === 'agent'
        ? ('agent' as const)
        : m.role === 'system'
          ? ('system' as const)
          : m.role === 'assistant'
            ? ('assistant' as const)
            : ('user' as const),
    content: m.content,
    authorName: m.authorName ?? null,
  }));
}

const ERROR_TEXT: Record<string, string> = {
  assistant_unavailable:
    'Super Feliz is not enabled yet. An administrator can configure it under Settings → AI Assistant.',
  user_limit: 'You have reached your daily message limit for Super Feliz.',
  company_limit: 'Your company has reached its daily Super Feliz limit.',
  provider_error: 'Super Feliz could not answer right now. Please try again in a moment.',
};

const ARABIC = /[\u0600-\u06FF]/;
const detectLang = (text: string): 'ar' | 'en' => (ARABIC.test(text) ? 'ar' : 'en');

const SUGGESTION_SETS: Record<
  'ar' | 'en',
  { base: string[]; company: string[]; invoice: string[]; payment: string[]; service: string[] }
> = {
  en: {
    company: [
      'Who is Pencil?',
      'What services do you offer?',
      'What is Super Feliz?',
      'What are your prices?',
    ],
    base: [
      'What are my unpaid invoices?',
      'Show my latest payments',
      'Which subscriptions end soon?',
      'What services do I have?',
      'How many clients do I have?',
    ],
    invoice: ['Which invoices are overdue?', 'Show my latest payments'],
    payment: ['What are my unpaid invoices?', 'Which invoices are overdue?'],
    service: ['What are my unpaid invoices?', 'Which subscriptions end soon?'],
  },
  ar: {
    company: [
      'إنتوا مين؟',
      'إيه خدماتكم؟',
      'إيه Super Feliz؟',
      'إيه أسعاركم؟',
    ],
    base: [
      'إيه فواتيري غير المدفوعة؟',
      'إيه آخر مدفوعاتي؟',
      'أنهي اشتراكات هتنتهي قريب؟',
      'إيه الخدمات اللي عندي؟',
      'عندي كام عميل؟',
    ],
    invoice: ['أنهي فواتير متأخرة؟', 'إيه آخر مدفوعاتي؟'],
    payment: ['إيه فواتيري غير المدفوعة؟', 'أنهي فواتير متأخرة؟'],
    service: ['إيه فواتيري غير المدفوعة؟', 'أنهي اشتراكات هتنتهي قريب؟'],
  },
};

/**
 * Quick-reply chips: follow-ups derived from what the assistant just
 * talked about (invoice / payment / service topics in its last reply),
 * topped up with the general set, minus anything already asked. Runs
 * entirely client-side - no extra model call, no extra cost.
 */
function suggestionsFor(messages: ChatMsg[], lang: 'ar' | 'en'): string[] {
  const sets = SUGGESTION_SETS[lang];
  const lastReply =
    [...messages].reverse().find((m) => m.role === 'assistant')?.content ?? '';
  const pool: string[] = [];
  if (/invoice|فاتور/i.test(lastReply)) pool.push(...sets.invoice);
  if (/payment|paid|دفع|مدفوع|سداد/i.test(lastReply)) pool.push(...sets.payment);
  if (/subscription|service|renew|اشتراك|خدم|تجديد/i.test(lastReply)) pool.push(...sets.service);
  // Company questions and data questions alternate so both stay visible.
  pool.push(sets.company[0], sets.base[0], sets.company[1], sets.base[1], ...sets.company, ...sets.base);
  const asked = new Set(messages.filter((m) => m.role === 'user').map((m) => m.content));
  return [...new Set(pool)].filter((q) => q && !asked.has(q)).slice(0, 4);
}

export default function LiveChatPage() {
  const [messages, setMessages] = useState<ChatMsg[]>([]);
  const [conversationId, setConversationId] = useState<string | null>(null);
  const [enabled, setEnabled] = useState<boolean | null>(null);
  const [supportStatus, setSupportStatus] = useState<'open' | null>(null);
  const [escalating, setEscalating] = useState(false);
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const bottomRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    fetch('/api/chat')
      .then((r) => r.json())
      .then((data: { enabled?: boolean; conversationId?: string | null; supportStatus?: string | null; messages?: Array<{ role: string; content: string; authorName?: string | null }> }) => {
        setEnabled(Boolean(data.enabled));
        setConversationId(data.conversationId ?? null);
        setSupportStatus(data.supportStatus === 'open' ? 'open' : null);
        setMessages(toChatMsgs(data.messages));
      })
      .catch(() => setEnabled(false));
  }, []);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, sending]);

  const sendingRef = useRef(false);
  useEffect(() => {
    sendingRef.current = sending;
  }, [sending]);

  // Pick up human agent replies (and thread status) without a reload.
  useEffect(() => {
    if (!conversationId) return;
    const t = setInterval(() => {
      if (sendingRef.current) return;
      fetch('/api/chat')
        .then((r) => r.json())
        .then((data: { supportStatus?: string | null; messages?: Array<{ role: string; content: string; authorName?: string | null }> }) => {
          setSupportStatus(data.supportStatus === 'open' ? 'open' : null);
          setMessages((prev) => {
            const next = toChatMsgs(data.messages);
            return next.length >= prev.length ? next : prev;
          });
        })
        .catch(() => undefined);
    }, 20000);
    return () => clearInterval(t);
  }, [conversationId]);

  const send = async (preset?: string) => {
    const text = (preset ?? input).trim();
    if (!text || sending) return;
    setInput('');
    setMessages((prev) => [...prev, { role: 'user', content: text }]);
    setSending(true);
    try {
      const res = await fetch('/api/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ message: text, conversationId }),
      });
      const data = (await res.json()) as { reply?: string; conversationId?: string; error?: string };
      if (res.ok && data.reply) {
        setConversationId(data.conversationId ?? conversationId);
        setMessages((prev) => [...prev, { role: 'assistant', content: data.reply as string }]);
      } else {
        setMessages((prev) => [
          ...prev,
          { role: 'assistant', content: ERROR_TEXT[data.error ?? ''] ?? ERROR_TEXT.provider_error },
        ]);
      }
    } catch {
      setMessages((prev) => [...prev, { role: 'assistant', content: ERROR_TEXT.provider_error }]);
    } finally {
      setSending(false);
    }
  };

  const lastUserText =
    [...messages].reverse().find((m) => m.role === 'user')?.content ?? '';
  const lang: 'ar' | 'en' = input.trim()
    ? detectLang(input)
    : lastUserText
      ? detectLang(lastUserText)
      : 'en';
  const suggestions = enabled ? suggestionsFor(messages, lang) : [];

  const escalate = async () => {
    if (escalating || supportStatus === 'open') return;
    setEscalating(true);
    try {
      const res = await fetch('/api/chat/escalate', { method: 'POST' });
      const data = (await res.json()) as { status?: string };
      if (res.ok && data.status === 'open') {
        setSupportStatus('open');
        setMessages((prev) => [
          ...prev,
          {
            role: 'system',
            content:
              'You asked to talk to a real agent. A support agent has been notified and will reply here. You can keep asking Super Feliz in the meantime.',
          },
        ]);
      }
    } finally {
      setEscalating(false);
    }
  };

  const startNew = () => {
    setConversationId(null);
    setSupportStatus(null);
    setMessages([]);
  };

  return (
    <div className="mx-auto max-w-3xl space-y-4">
      <div className="flex items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          {/* The project's own Super Feliz artwork (public/superfeliz.svg). */}
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/superfeliz.svg" alt="Super Feliz" className="h-11 w-11 rounded-full object-cover" />
          <div>
            <h1 className="text-xl font-bold">Super Feliz</h1>
            <p className="text-sm text-muted-foreground">
              Live chat — answers from your company&apos;s live panel data.
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          {supportStatus === 'open' ? (
            <span className="text-xs font-medium text-emerald-600">
              A support agent has been notified
            </span>
          ) : (
            <Button variant="outline" size="sm" onClick={() => void escalate()} disabled={escalating}>
              {escalating ? (
                <Loader2 className="h-4 w-4 mr-1 animate-spin" />
              ) : (
                <Headset className="h-4 w-4 mr-1" />
              )}
              Talk to a real agent
            </Button>
          )}
          <Button variant="outline" size="sm" onClick={startNew}>
            <Plus className="h-4 w-4 mr-1" /> New chat
          </Button>
        </div>
      </div>

      <div className="rounded-xl border border-border bg-card flex flex-col h-[60vh]">
        <div className="flex-1 overflow-y-auto p-4 space-y-3">
          {enabled === null && (
            <div className="flex items-center gap-2 text-sm text-muted-foreground">
              <Loader2 className="h-4 w-4 animate-spin" /> Loading…
            </div>
          )}
          {enabled === false && (
            <div className="rounded-lg bg-muted p-4 text-sm text-muted-foreground">
              {ERROR_TEXT.assistant_unavailable}
            </div>
          )}
          {enabled && messages.length === 0 && (
            <div className="rounded-lg bg-muted p-4 text-sm text-muted-foreground">
              Ask me about your invoices, payments, subscriptions and services —
              for example: “What are my unpaid invoices?” / “إيه فواتيري غير المدفوعة؟”
            </div>
          )}
          {messages.map((m, i) => {
            if (m.role === 'system') {
              return (
                <p key={i} className="text-center text-xs text-muted-foreground px-4">
                  {m.content}
                </p>
              );
            }
            return (
              <div key={i} className={cn('flex gap-2', m.role === 'user' ? 'justify-end' : 'justify-start')}>
                {m.role === 'assistant' && (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src="/superfeliz.svg" alt="" className="h-7 w-7 rounded-full object-cover shrink-0 mt-0.5" />
                )}
                {m.role === 'agent' && (
                  <span className="h-7 w-7 rounded-full bg-emerald-600 text-white flex items-center justify-center shrink-0 mt-0.5">
                    <Headset className="h-4 w-4" />
                  </span>
                )}
                <div
                  className={cn(
                    'max-w-[80%] rounded-2xl px-3.5 py-2.5 text-sm',
                    m.role !== 'assistant' && 'whitespace-pre-wrap',
                    m.role === 'user' && 'bg-primary text-primary-foreground',
                    m.role === 'assistant' && 'bg-muted text-foreground',
                    m.role === 'agent' && 'bg-emerald-600/10 text-foreground border border-emerald-600/30',
                  )}
                >
                  {m.role === 'agent' && (
                    <span className="block text-[11px] font-semibold text-emerald-700 mb-0.5">
                      {m.authorName ?? 'Support agent'}
                    </span>
                  )}
                  {m.role === 'assistant' ? (
                    <AssistantMarkdown text={m.content} />
                  ) : (
                    m.content
                  )}
                </div>
              </div>
            );
          })}
          {sending && (
            <div className="flex items-center gap-2 text-sm text-muted-foreground">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src="/superfeliz.svg" alt="" className="h-7 w-7 rounded-full object-cover" />
              <Loader2 className="h-4 w-4 animate-spin" /> Super Feliz is typing…
            </div>
          )}
          <div ref={bottomRef} />
        </div>
        {suggestions.length > 0 && (
          <div className="flex flex-wrap gap-2 px-3 pt-3">
            {suggestions.map((q) => (
              <button
                key={q}
                type="button"
                onClick={() => void send(q)}
                disabled={sending}
                className="rounded-full border border-border bg-background px-3 py-1.5 text-xs font-medium text-foreground transition-colors hover:bg-accent disabled:opacity-50"
              >
                {q}
              </button>
            ))}
          </div>
        )}
        <div className="border-t border-border p-3 flex items-center gap-2">
          <Input
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') void send();
            }}
            placeholder="Ask about your invoices, payments, services…"
            disabled={!enabled || sending}
            maxLength={2000}
          />
          <Button onClick={() => void send()} disabled={!enabled || sending || !input.trim()}>
            <Send className="h-4 w-4" />
          </Button>
        </div>
      </div>
      <p className="text-xs text-muted-foreground">
        Super Feliz is read-only: it answers questions from your company&apos;s data and cannot
        create, change or send anything.
      </p>
    </div>
  );
}
