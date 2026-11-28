'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { CheckCheck, Loader2, RefreshCw, Send } from 'lucide-react';
import { toast } from 'sonner';
import { cn } from '@/lib/core/utils';
import {
  getSupportThreads,
  getSupportThread,
  replyToSupportThread,
  closeSupportThread,
  type SupportThreadSummary,
  type SupportThreadDetail,
} from '@/app/actions/support/support-inbox';

export default function SupportInboxPage() {
  const [threads, setThreads] = useState<SupportThreadSummary[]>([]);
  const [detail, setDetail] = useState<SupportThreadDetail | null>(null);
  const [forbidden, setForbidden] = useState(false);
  const [loading, setLoading] = useState(true);
  const [reply, setReply] = useState('');
  const [sending, setSending] = useState(false);
  const selectedId = useRef<string | null>(null);
  const bottomRef = useRef<HTMLDivElement>(null);

  const loadThreads = useCallback(async () => {
    const res = await getSupportThreads();
    if (res.success) setThreads(res.data);
    else setForbidden(true);
    setLoading(false);
  }, []);

  const loadDetail = useCallback(async (id: string) => {
    const res = await getSupportThread(id);
    if (res.success) setDetail(res.data);
  }, []);

  useEffect(() => {
    void loadThreads();
    const t = setInterval(() => {
      void loadThreads();
      if (selectedId.current) void loadDetail(selectedId.current);
    }, 20000);
    return () => clearInterval(t);
  }, [loadThreads, loadDetail]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [detail?.messages.length]);

  const select = (id: string) => {
    selectedId.current = id;
    void loadDetail(id);
  };

  const sendReply = async () => {
    if (!detail || !reply.trim() || sending) return;
    setSending(true);
    try {
      const res = await replyToSupportThread(detail.id, reply.trim());
      if (res.success) {
        setReply('');
        await loadDetail(detail.id);
        await loadThreads();
      } else {
        toast.error(res.error || 'Could not send the reply');
      }
    } finally {
      setSending(false);
    }
  };

  const closeThread = async () => {
    if (!detail) return;
    const res = await closeSupportThread(detail.id);
    if (res.success) {
      toast.success('Thread closed');
      await loadDetail(detail.id);
      await loadThreads();
    } else {
      toast.error(res.error || 'Could not close the thread');
    }
  };

  if (forbidden) {
    return (
      <div className="rounded-xl border border-border bg-card p-6 text-sm text-muted-foreground">
        The Support Inbox is available to the platform operator only.
      </div>
    );
  }

  const openCount = threads.filter((t) => t.status === 'open').length;

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold">Support Inbox</h1>
          <p className="text-sm text-muted-foreground">
            “Talk to a real agent” requests from Super Feliz chats. {openCount} open.
          </p>
        </div>
        <Button variant="outline" size="sm" onClick={() => void loadThreads()}>
          <RefreshCw className="h-4 w-4 mr-1" /> Refresh
        </Button>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
        <div className="lg:col-span-4 rounded-xl border border-border bg-card divide-y divide-border overflow-hidden">
          {loading && (
            <div className="flex items-center gap-2 p-4 text-sm text-muted-foreground">
              <Loader2 className="h-4 w-4 animate-spin" /> Loading…
            </div>
          )}
          {!loading && threads.length === 0 && (
            <p className="p-4 text-sm text-muted-foreground">No support requests yet.</p>
          )}
          {threads.map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => select(t.id)}
              className={cn(
                'w-full text-left p-3.5 transition-colors hover:bg-accent/50',
                detail?.id === t.id && 'bg-accent/60',
              )}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="font-medium text-sm">{t.userName}</span>
                <span
                  className={cn(
                    'text-[10px] font-bold uppercase px-1.5 py-0.5 rounded',
                    t.status === 'open'
                      ? 'bg-emerald-500/15 text-emerald-600'
                      : 'bg-muted text-muted-foreground',
                  )}
                >
                  {t.status}
                </span>
              </div>
              <p className="text-xs text-muted-foreground mt-0.5">
                {t.companyName} · @{t.userUsername}
              </p>
              {t.lastMessage && (
                <p className="text-xs text-muted-foreground mt-1 line-clamp-2">{t.lastMessage}</p>
              )}
            </button>
          ))}
        </div>

        <div className="lg:col-span-8 rounded-xl border border-border bg-card flex flex-col h-[65vh]">
          {!detail ? (
            <div className="flex-1 flex items-center justify-center text-sm text-muted-foreground p-6">
              Select a thread to read and reply.
            </div>
          ) : (
            <>
              <div className="flex items-center justify-between gap-3 border-b border-border p-3.5">
                <div>
                  <p className="font-medium text-sm">
                    {detail.userName} <span className="text-muted-foreground">@{detail.userUsername}</span>
                  </p>
                  <p className="text-xs text-muted-foreground">{detail.companyName}</p>
                </div>
                {detail.status === 'open' ? (
                  <Button size="sm" variant="outline" onClick={() => void closeThread()}>
                    <CheckCheck className="h-4 w-4 mr-1" /> Close thread
                  </Button>
                ) : (
                  <span className="text-xs text-muted-foreground">Closed</span>
                )}
              </div>
              <div className="flex-1 overflow-y-auto p-4 space-y-3">
                {detail.messages.map((m, i) => {
                  if (m.role === 'system') {
                    return (
                      <p key={i} className="text-center text-xs text-muted-foreground">
                        {m.content}
                      </p>
                    );
                  }
                  const mine = m.role === 'agent';
                  return (
                    <div key={i} className={cn('flex', m.role === 'user' ? 'justify-start' : 'justify-end')}>
                      <div
                        className={cn(
                          'max-w-[80%] rounded-2xl px-3.5 py-2.5 text-sm whitespace-pre-wrap',
                          m.role === 'user' && 'bg-muted text-foreground',
                          m.role === 'assistant' && 'bg-secondary text-foreground',
                          mine && 'bg-primary text-primary-foreground',
                        )}
                      >
                        {mine && m.authorName && (
                          <span className="block text-[11px] opacity-80 mb-0.5">{m.authorName} (support)</span>
                        )}
                        {m.role === 'assistant' && (
                          <span className="block text-[11px] opacity-70 mb-0.5">Super Feliz (AI)</span>
                        )}
                        {m.content}
                      </div>
                    </div>
                  );
                })}
                <div ref={bottomRef} />
              </div>
              {detail.status === 'open' && (
                <div className="border-t border-border p-3 flex items-center gap-2">
                  <Input
                    value={reply}
                    onChange={(e) => setReply(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') void sendReply();
                    }}
                    placeholder="Reply as a support agent…"
                    disabled={sending}
                    maxLength={4000}
                  />
                  <Button onClick={() => void sendReply()} disabled={sending || !reply.trim()}>
                    {sending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
                  </Button>
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
