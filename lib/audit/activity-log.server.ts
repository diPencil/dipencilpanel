import { prisma } from '@/lib/db/prisma';
import type { SessionPayload } from '@/lib/auth/auth';

export interface ActivityLogEntry {
  action: string;
  entityType: string;
  entityId?: string | null;
  entityLabel?: string | null;
  /** Whitelisted, non-secret fields only - see the model comment. */
  details?: Record<string, unknown> | null;
}

/**
 * Append one row to the company's activity log (panel item د).
 *
 * Never throws: a logging failure must not fail the business action that
 * triggered it, so every error is swallowed after a console note. The
 * actor's name, role and company are snapshotted from the database (the
 * session payload carries none of them reliably), which also keeps the
 * log readable after the user is renamed.
 *
 * Call sites run this AFTER the mutation has succeeded and must pass
 * whitelisted details only: no passwords (not even field values), no
 * tokens, no SMTP/IMAP credentials, no full permission payloads.
 */
export async function logActivity(
  session: SessionPayload | null | undefined,
  entry: ActivityLogEntry,
): Promise<void> {
  try {
    if (!session?.userId) return;
    const actor = await prisma.user.findUnique({
      where: { id: session.userId },
      select: { name: true, companyId: true, role: { select: { name: true } } },
    });
    if (!actor) return;
    await prisma.activityLog.create({
      data: {
        companyId: actor.companyId,
        userId: session.userId,
        userName: actor.name,
        userRole: actor.role?.name ?? null,
        action: entry.action,
        entityType: entry.entityType,
        entityId: entry.entityId ?? null,
        entityLabel: entry.entityLabel ?? null,
        details: entry.details ? JSON.stringify(entry.details) : null,
      },
    });
  } catch (error) {
    console.error('[activity-log] failed to record', entry.action, error);
  }
}
