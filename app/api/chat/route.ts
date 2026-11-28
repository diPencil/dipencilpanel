/**
 * Super Feliz chat API (Route Handler - middleware skips /api, so the
 * session is verified here, per the api-auth contract).
 *
 * POST { message, conversationId? } -> { reply, conversationId }
 * GET -> the caller's latest conversation + whether the assistant is on.
 *
 * Tenant isolation: the company is resolved from the caller's database
 * user row (getSessionTenant). Any companyId in the request is ignored,
 * and the model only ever receives the snapshot built for that company.
 * The assistant is read-only: this route performs no business writes -
 * it only stores the chat's own history rows.
 */

import { NextResponse } from 'next/server';
import { prisma } from '@/lib/db/prisma';
import { requireApiSession } from '@/lib/auth/api-auth';
import { getSessionTenant } from '@/lib/auth/auth-guard';
import {
  getAiPool,
  chatWithRotation,
  type ChatTurn,
} from '@/lib/chat/provider';
import { buildChatContext, buildSystemPrompt, detectLanguage } from '@/lib/chat/context';
import { buildKnowledgeContext } from '@/lib/chat/knowledge';

const MAX_MESSAGE_LENGTH = 2000;
const HISTORY_WINDOW = 10;
const HISTORY_LOAD = 50;

export async function GET() {
  const auth = await requireApiSession();
  if (!auth.ok) return auth.response;
  const tenant = await getSessionTenant();
  if (!tenant) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  const config = await getAiPool();
  const conversation = await prisma.chatConversation.findFirst({
    where: { companyId: tenant.companyId, userId: tenant.session.userId },
    orderBy: { updatedAt: 'desc' },
    select: { id: true },
  });
  if (!conversation) {
    return NextResponse.json({
      enabled: config !== null,
      conversationId: null,
      supportStatus: null,
      messages: [],
    });
  }
  const openThread = await prisma.supportThread.findFirst({
    where: { conversationId: conversation.id, status: 'open' },
    select: { id: true },
  });
  const messages = await prisma.chatMessage.findMany({
    where: { conversationId: conversation.id },
    orderBy: { createdAt: 'desc' },
    take: HISTORY_LOAD,
    select: { role: true, content: true, createdAt: true, authorUserId: true },
  });
  // Names for human agent replies (role "agent"), resolved in one lookup.
  const authorIds = [
    ...new Set(messages.map((m) => m.authorUserId).filter((x): x is string => Boolean(x))),
  ];
  const authors =
    authorIds.length > 0
      ? await prisma.user.findMany({
          where: { id: { in: authorIds } },
          select: { id: true, name: true },
        })
      : [];
  const authorName = new Map(authors.map((a) => [a.id, a.name]));
  return NextResponse.json({
    enabled: config !== null,
    conversationId: conversation.id,
    supportStatus: openThread ? 'open' : null,
    messages: messages.reverse().map((m) => ({
      role: m.role,
      content: m.content,
      createdAt: m.createdAt,
      authorName: m.authorUserId ? (authorName.get(m.authorUserId) ?? null) : null,
    })),
  });
}

export async function POST(request: Request) {
  const auth = await requireApiSession();
  if (!auth.ok) return auth.response;
  const tenant = await getSessionTenant();
  if (!tenant) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  const { session, companyId } = tenant;

  let body: { message?: unknown; conversationId?: unknown };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return NextResponse.json({ error: 'Invalid request' }, { status: 400 });
  }
  const message = typeof body.message === 'string' ? body.message.trim() : '';
  if (!message || message.length > MAX_MESSAGE_LENGTH) {
    return NextResponse.json({ error: 'Invalid message' }, { status: 400 });
  }

  const config = await getAiPool();
  if (!config) {
    return NextResponse.json(
      { error: 'assistant_unavailable' },
      { status: 503 },
    );
  }

  // Daily limits, counted from the chat's own history rows (user turns).
  const startOfDay = new Date();
  startOfDay.setUTCHours(0, 0, 0, 0);
  const userToday = await prisma.chatMessage.count({
    where: {
      role: 'user',
      createdAt: { gte: startOfDay },
      conversation: { companyId, userId: session.userId },
    },
  });
  if (userToday >= config.dailyLimitPerUser) {
    return NextResponse.json({ error: 'user_limit' }, { status: 429 });
  }
  const companyToday = await prisma.chatMessage.count({
    where: {
      role: 'user',
      createdAt: { gte: startOfDay },
      conversation: { companyId },
    },
  });
  if (companyToday >= config.dailyLimitPerCompany) {
    return NextResponse.json({ error: 'company_limit' }, { status: 429 });
  }

  // The conversation must belong to this user in this company - a foreign
  // conversationId is treated as "start a new one", never an error leak.
  let conversation =
    typeof body.conversationId === 'string'
      ? await prisma.chatConversation.findFirst({
          where: { id: body.conversationId, companyId, userId: session.userId },
          select: { id: true },
        })
      : null;
  if (!conversation) {
    conversation = await prisma.chatConversation.create({
      data: { companyId, userId: session.userId, title: message.slice(0, 60) },
      select: { id: true },
    });
  }

  const previous = await prisma.chatMessage.findMany({
    where: { conversationId: conversation.id },
    orderBy: { createdAt: 'desc' },
    take: HISTORY_WINDOW,
    select: { role: true, content: true },
  });
  const history: ChatTurn[] = previous
    .reverse()
    // Human agent replies join the model history as assistant turns;
    // system notices are panel UI only and are not sent to the model.
    .filter((m) => m.role !== 'system')
    .map((m) => ({
      role: m.role === 'user' ? ('user' as const) : ('assistant' as const),
      content: m.content,
    }));

  await prisma.chatMessage.create({
    data: { conversationId: conversation.id, role: 'user', content: message },
  });

  const language = detectLanguage(message);
  const snapshot = await buildChatContext(session, companyId);
  const knowledge = buildKnowledgeContext(message, language);
  const system = buildSystemPrompt(language, snapshot, knowledge);

  let reply: string;
  try {
    reply = await chatWithRotation(config, system, [
      ...history,
      { role: 'user', content: message },
    ]);
  } catch (error) {
    console.error(
      '[feliz] chat failed:',
      error instanceof Error ? error.message : 'unknown error',
    );
    return NextResponse.json({ error: 'provider_error' }, { status: 502 });
  }

  await prisma.chatMessage.create({
    data: { conversationId: conversation.id, role: 'assistant', content: reply },
  });
  await prisma.chatConversation.update({
    where: { id: conversation.id },
    data: { updatedAt: new Date() },
  });

  return NextResponse.json({ reply, conversationId: conversation.id });
}
