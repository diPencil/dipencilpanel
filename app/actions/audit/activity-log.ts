'use server';

import { prisma } from '@/lib/db/prisma';
import { requireOperatorAdmin, requireTenantAccess } from '@/lib/auth/auth-guard';

export interface ActivityLogRow {
  id: string;
  userName: string;
  userRole: string | null;
  action: string;
  entityType: string;
  entityId: string | null;
  entityLabel: string | null;
  details: string | null;
  createdAt: string;
}

/**
 * Panel item د + engineer decision 2026-11-28: the activity log is
 * visible to Pencil admins (operator) only - cross-company log access
 * is not a tenant capability. The tenant check scopes the rows to the
 * requested company.
 */
export async function getActivityLog(companyId: string, limit = 200) {
  const session = await requireOperatorAdmin();
  if (!session) return { success: false as const, error: 'Forbidden' };
  await requireTenantAccess(companyId);
  try {
    const rows = await prisma.activityLog.findMany({
      where: { companyId },
      orderBy: { createdAt: 'desc' },
      take: Math.min(Math.max(limit, 1), 500),
    });
    const data: ActivityLogRow[] = rows.map((row) => ({
      id: row.id,
      userName: row.userName,
      userRole: row.userRole,
      action: row.action,
      entityType: row.entityType,
      entityId: row.entityId,
      entityLabel: row.entityLabel,
      details: row.details,
      createdAt: row.createdAt.toISOString(),
    }));
    return { success: true as const, data };
  } catch (error) {
    return { success: false as const, error: String(error) };
  }
}
