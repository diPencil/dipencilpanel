'use server';

/**
 * Support Inbox - the operator side of "Talk to a real agent".
 *
 * Every action is gated by requireOperatorAdmin: only a '*' admin of the
 * OPERATOR company can see or work support threads. Tenant admins never
 * reach this data, and a thread only ever contains what its user typed
 * plus agent replies (the AI data snapshot is never persisted), so no
 * company data can leak through the inbox.
 */

import { prisma } from '@/lib/db/prisma';
import { requireOperatorAdmin } from '@/lib/auth/auth-guard';
import { logActivity } from '@/lib/audit/activity-log.server';

export interface SupportThreadSummary {
  id: string;
  status: string;
  createdAt: string;
  companyName: string;
  userName: string;
  userUsername: string;
  lastMessage: string | null;
  lastMessageAt: string | null;
}

export interface SupportThreadDetail extends SupportThreadSummary {
  conversationId: string;
  messages: Array<{
    role: string;
    content: string;
    createdAt: string;
    authorName: string | null;
  }>;
}

type Result<T> = { success: true; data: T } | { success: false; error: string };
const forbidden = { success: false as const, error: 'Forbidden' };

export async function getOpenSupportCount(): Promise<Result<number>> {
  const session = await requireOperatorAdmin();
  if (!session) return { success: true as const, data: 0 };
  const count = await prisma.supportThread.count({ where: { status: 'open' } });
  return { success: true as const, data: count };
}

export async function getSupportThreads(): Promise<Result<SupportThreadSummary[]>> {
  const session = await requireOperatorAdmin();
  if (!session) return forbidden;
  const threads = await prisma.supportThread.findMany({
    orderBy: [{ status: 'desc' }, { createdAt: 'desc' }],
    take: 100,
    include: {
      company: { select: { name: true } },
      user: { select: { name: true, username: true } },
      conversation: {
        select: {
          messages: {
            orderBy: { createdAt: 'desc' },
            take: 1,
            select: { content: true, createdAt: true },
          },
        },
      },
    },
  });
  return {
    success: true as const,
    data: threads.map((t) => ({
      id: t.id,
      status: t.status,
      createdAt: t.createdAt.toISOString(),
      companyName: t.company.name,
      userName: t.user.name,
      userUsername: t.user.username,
      lastMessage: t.conversation.messages[0]?.content.slice(0, 140) ?? null,
      lastMessageAt: t.conversation.messages[0]?.createdAt.toISOString() ?? null,
    })),
  };
}

export async function getSupportThread(id: string): Promise<Result<SupportThreadDetail>> {
  const session = await requireOperatorAdmin();
  if (!session) return forbidden;
  const thread = await prisma.supportThread.findUnique({
    where: { id },
    include: {
      company: { select: { name: true } },
      user: { select: { name: true, username: true } },
      conversation: {
        select: {
          messages: {
            orderBy: { createdAt: 'asc' },
            take: 200,
            select: { role: true, content: true, createdAt: true, authorUserId: true },
          },
        },
      },
    },
  });
  if (!thread) return { success: false as const, error: 'Thread not found' };
  const authorIds = [
    ...new Set(
      thread.conversation.messages
        .map((m) => m.authorUserId)
        .filter((x): x is string => Boolean(x)),
    ),
  ];
  const authors =
    authorIds.length > 0
      ? await prisma.user.findMany({
          where: { id: { in: authorIds } },
          select: { id: true, name: true },
        })
      : [];
  const authorName = new Map(authors.map((a) => [a.id, a.name]));
  const last = thread.conversation.messages[thread.conversation.messages.length - 1];
  return {
    success: true as const,
    data: {
      id: thread.id,
      status: thread.status,
      createdAt: thread.createdAt.toISOString(),
      companyName: thread.company.name,
      userName: thread.user.name,
      userUsername: thread.user.username,
      lastMessage: last?.content.slice(0, 140) ?? null,
      lastMessageAt: last?.createdAt.toISOString() ?? null,
      conversationId: thread.conversationId,
      messages: thread.conversation.messages.map((m) => ({
        role: m.role,
        content: m.content,
        createdAt: m.createdAt.toISOString(),
        authorName: m.authorUserId ? (authorName.get(m.authorUserId) ?? null) : null,
      })),
    },
  };
}

export async function replyToSupportThread(
  id: string,
  content: string,
): Promise<Result<{ ok: true }>> {
  const session = await requireOperatorAdmin();
  if (!session) return forbidden;
  const text = content.trim();
  if (!text || text.length > 4000) {
    return { success: false as const, error: 'Invalid message' };
  }
  const thread = await prisma.supportThread.findUnique({
    where: { id },
    select: { id: true, status: true, conversationId: true },
  });
  if (!thread) return { success: false as const, error: 'Thread not found' };
  if (thread.status !== 'open') {
    return { success: false as const, error: 'Thread is closed' };
  }
  await prisma.chatMessage.create({
    data: {
      conversationId: thread.conversationId,
      role: 'agent',
      authorUserId: session.userId,
      content: text,
    },
  });
  await logActivity(session, {
    action: 'support.reply',
    entityType: 'support_thread',
    entityId: id,
  });
  return { success: true as const, data: { ok: true as const } };
}

export async function closeSupportThread(id: string): Promise<Result<{ ok: true }>> {
  const session = await requireOperatorAdmin();
  if (!session) return forbidden;
  const thread = await prisma.supportThread.findUnique({
    where: { id },
    select: { id: true, status: true },
  });
  if (!thread) return { success: false as const, error: 'Thread not found' };
  await prisma.supportThread.update({
    where: { id },
    data: { status: 'closed', closedAt: new Date(), closedById: session.userId },
  });
  await logActivity(session, {
    action: 'support.close',
    entityType: 'support_thread',
    entityId: id,
  });
  return { success: true as const, data: { ok: true as const } };
}
