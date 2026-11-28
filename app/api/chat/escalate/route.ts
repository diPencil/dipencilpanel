/**
 * Super Feliz - "Talk to a real agent" escalation (Route Handler).
 *
 * POST: open a SupportThread on the caller's latest conversation (or a
 * fresh one). Until this is called, the user talks to the AI only - the
 * thread is what makes a human join. The operator works threads from
 * the Support Inbox; replies come back into this same conversation as
 * role "agent" messages.
 *
 * Tenant isolation: companyId/userId come from the caller's session
 * tenant (database user row), never from the request body.
 */

import { NextResponse } from 'next/server';
import { prisma } from '@/lib/db/prisma';
import { requireApiSession } from '@/lib/auth/api-auth';
import { getSessionTenant } from '@/lib/auth/auth-guard';

export async function POST() {
  const auth = await requireApiSession();
  if (!auth.ok) return auth.response;
  const tenant = await getSessionTenant();
  if (!tenant) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  const { session, companyId } = tenant;

  let conversation = await prisma.chatConversation.findFirst({
    where: { companyId, userId: session.userId },
    orderBy: { updatedAt: 'desc' },
    select: { id: true },
  });
  if (!conversation) {
    conversation = await prisma.chatConversation.create({
      data: { companyId, userId: session.userId, title: 'Support request' },
      select: { id: true },
    });
  }

  const existing = await prisma.supportThread.findFirst({
    where: { conversationId: conversation.id, status: 'open' },
    select: { id: true },
  });
  if (existing) {
    return NextResponse.json({ status: 'open', threadId: existing.id });
  }

  const thread = await prisma.supportThread.create({
    data: { conversationId: conversation.id, companyId, userId: session.userId },
    select: { id: true },
  });
  await prisma.chatMessage.create({
    data: {
      conversationId: conversation.id,
      role: 'system',
      content:
        'You asked to talk to a real agent. A support agent has been notified and will reply here. You can keep asking Super Feliz in the meantime.',
    },
  });
  return NextResponse.json({ status: 'open', threadId: thread.id });
}
